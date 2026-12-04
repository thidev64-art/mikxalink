import { Request, Response, NextFunction } from 'express';
import { PaymentService } from '../services/payment.service';
import { InitiateOrderPaymentInput } from '../domain/schemas/order-payment.schema';
import { isPaymentTestModeEnabled, isProductionEnvironment } from '../config/env';

export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  /**
   * POST /api/v1/public/orders/:reference/pay
   * Initialise le paiement d'une commande publique existante.
   * Exige exclusivement l'en-tête HTTP X-Order-Token.
   */
  initiatePayment = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const orderReference = req.params.reference as string;
      const secretToken = req.headers['x-order-token'] as string;
      const input = req.body as InitiateOrderPaymentInput;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;
      const userAgent = req.headers['user-agent'] as string;

      const result = await this.paymentService.initiateOrderPayment(
        orderReference,
        secretToken,
        {
          returnUrl: input.returnUrl,
          clientIp,
          userAgent,
        }
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/public/payments/webhook
   * Point d'entrée de notification des prestataires de paiement.
   * Authentifié cryptographiquement par signature HMAC sur le corps HTTP brut.
   *
   * Mission 05.13-C2.1 : le corps brut (`req.rawBody`) capturé par le middleware
   * `express.json({ verify })` est transmis à la passerelle pour garantir que la
   * signature est vérifiée sur les octets exacts reçus sur le réseau.
   */
  handleWebhook = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;
      const rawBody = (req as any).rawBody as Buffer | string | undefined;

      const result = await this.paymentService.handleWebhook(
        req.headers,
        req.body,
        clientIp,
        rawBody
      );

      res.status(200).json({
        success: result.success,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/payments/test-mode
   * Indique explicitement au frontend si le mode de paiement simulé est activé.
   * Retourne toujours `{ enabled: false }` en production ou lorsque le mode test est désactivé.
   */
  getTestModeStatus = (_req: Request, res: Response): void => {
    res.status(200).json({
      success: true,
      data: {
        enabled: isPaymentTestModeEnabled(),
      },
    });
  };

  /**
   * POST /api/v1/public/orders/:reference/pay/simulate
   * Déclenche en environnement local/staging autorisé (mode test activé) la simulation d'un événement de paiement.
   * Exige X-Order-Token et renvoie 403 Forbidden en production ou si le mode test est désactivé.
   */
  simulatePayment = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const isTestEnv = (process.env.APP_ENV || process.env.NODE_ENV) === 'test';
      if (isProductionEnvironment() || (!isPaymentTestModeEnabled() && !isTestEnv)) {
        res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN',
            message:
              'Le simulateur de paiement est désactivé ou strictement interdit en environnement de production',
          },
        });
        return;
      }

      const orderReference = req.params.reference as string;
      const secretToken = req.headers['x-order-token'] as string;
      const rawStatus = req.body?.status;
      const outcome: 'confirmed' | 'pending' | 'failed' =
        rawStatus === 'failed'
          ? 'failed'
          : rawStatus === 'pending'
            ? 'pending'
            : 'confirmed';
      const eventId =
        typeof req.body?.eventId === 'string' && req.body.eventId.trim().length > 0
          ? req.body.eventId.trim()
          : undefined;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;

      const result = await this.paymentService.simulateOrderPaymentWebhook(
        orderReference,
        secretToken,
        outcome,
        clientIp,
        eventId ? { eventId } : undefined
      );

      res.status(200).json({
        success: result.success,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
