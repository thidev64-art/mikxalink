import { Request, Response, NextFunction } from 'express';
import { RouterOnboardingService } from '../services/router-onboarding.service';
import { getExecutionContext } from './context.helper';
import { RouterOSVersion } from '../domain/types';

export class RouterOnboardingController {
  constructor(private readonly onboardingService: RouterOnboardingService) {}

  startOnboarding = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const result = await this.onboardingService.startOnboarding(req.body, context);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getOnboardingStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const routerId = req.params.id as string;
      const result = await this.onboardingService.getOnboardingStatus(routerId, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  checkOnboarding = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const routerId = req.params.id as string;
      const result = await this.onboardingService.checkAndAdvanceOnboarding(routerId, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  retryOnboarding = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const routerId = req.params.id as string;
      const rosVersion = (req.body?.rosVersion ?? req.query?.rosVersion) as
        | RouterOSVersion
        | 'auto'
        | undefined;
      const result = await this.onboardingService.retryOrRegenerateOnboarding(
        routerId,
        context,
        rosVersion
      );
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getRollbackScript = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const routerId = req.params.id as string;
      const rollbackScript = await this.onboardingService.getRollbackScript(routerId, context);
      res.status(200).json({
        success: true,
        data: {
          routerId,
          rollbackScript,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  fetchBootstrapScript = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const token = req.params.token as string;
      const { script } = await this.onboardingService.fetchBootstrapScriptByToken(token);
      res
        .status(200)
        .setHeader('Content-Type', 'text/plain; charset=utf-8')
        .setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
        .setHeader('Pragma', 'no-cache')
        .setHeader('X-Content-Type-Options', 'nosniff')
        .send(script);
    } catch (error) {
      next(error);
    }
  };
}
