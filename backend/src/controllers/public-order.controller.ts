import { Request, Response, NextFunction } from 'express';
import { PublicOrderService } from '../services/public-order.service';
import { CreatePublicOrderInput, RecoverPublicOrderInput } from '../domain/schemas/order.schema';

export class PublicOrderController {
  constructor(private publicOrderService: PublicOrderService) {}

  /**
   * Applique les en-têtes HTTP stricts interdisant toute mise en cache ou fuite Referer
   * sur les réponses publiques sensibles contenant ou pouvant contenir un ticket Hotspot
   * (Mission 05.13-C3.1).
   */
  private applySensitiveDeliveryHeaders(res: Response): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  /**
   * POST /api/v1/public/orders
   * Crée une commande publique de forfait Wi-Fi pour un client visiteur non authentifié.
   */
  createOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = req.body as CreatePublicOrderInput;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;
      const userAgent = req.headers['user-agent'] as string;

      const order = await this.publicOrderService.createOrder(input, {
        clientIp,
        userAgent,
      });

      res.status(201).json({
        success: true,
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/orders/:reference/status
   * Permet à l'acheteur de consulter l'état d'avancement de sa commande.
   * Exige exclusivement la transmission du jeton secret de possession via l'en-tête HTTP X-Order-Token.
   * Rejette les paramètres d'URL (?token=) pour prévenir les fuites de secrets dans les journaux d'accès web.
   */
  getOrderStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reference = req.params.reference as string;
      const token = req.headers['x-order-token'] as string;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;

      const status = await this.publicOrderService.getOrderStatus(reference, token, {
        clientIp,
      });

      this.applySensitiveDeliveryHeaders(res);
      res.status(200).json({
        success: true,
        data: status,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/orders/:reference/ticket
   * Permet à l'acheteur authentifié par son jeton de possession (X-Order-Token) de récupérer
   * les identifiants de son ticket Hotspot une fois la commande payée et synchronisée sur MikroTik.
   */
  getOrderTicket = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reference = req.params.reference as string;
      const token = req.headers['x-order-token'] as string;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;

      const delivery = await this.publicOrderService.getOrderTicket(reference, token, {
        clientIp,
      });

      this.applySensitiveDeliveryHeaders(res);
      res.status(200).json({
        success: true,
        data: delivery,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/public/orders/recover
   * Restaure la session d'une commande à partir de la paire (référence + numéro de téléphone)
   * si le client a perdu son onglet après paiement (fréquent sur portail captif mobile).
   */
  recoverOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = req.body as RecoverPublicOrderInput;
      const clientIp = (req.headers['x-forwarded-for'] as string) || req.ip;
      const userAgent = req.headers['user-agent'] as string;

      const recovered = await this.publicOrderService.recoverOrderSession(input, {
        clientIp,
        userAgent,
      });

      this.applySensitiveDeliveryHeaders(res);
      res.status(200).json({
        success: true,
        data: recovered,
      });
    } catch (error) {
      next(error);
    }
  };
}

