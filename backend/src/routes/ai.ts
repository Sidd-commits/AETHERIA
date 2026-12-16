import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AIService } from '../services/aiService.js';

export const aiRouter = Router();

const CommandRequestSchema = z.object({
  text: z.string().min(1).max(500)
});

const QueryRequestSchema = z.object({
  query: z.string().min(1).max(500),
  telemetry: z.record(z.string(), z.unknown()).optional()
});

aiRouter.post('/command', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parseResult = CommandRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: 'Invalid Request',
        details: z.treeifyError(parseResult.error)
      });
      return;
    }

    const command = await AIService.parseNaturalLanguageCommand(parseResult.data.text);
    if (!command) {
      res.status(422).json({
        error: 'Unrecognized Command',
        message: 'Could not reliably translate voice command into a safe simulation action.'
      });
      return;
    }

    res.json({
      success: true,
      command
    });
  } catch (err) {
    next(err);
  }
});

aiRouter.post('/query', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parseResult = QueryRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: 'Invalid Request',
        details: z.treeifyError(parseResult.error)
      });
      return;
    }

    const { query, telemetry } = parseResult.data;
    const sanitizedQuery = query.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 200);
    const readBoundedNumber = (val: unknown, min: number, max: number): number | null =>
      typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : null;

    const particleCount = readBoundedNumber(telemetry?.particleCount, 0, 1_000_000) ?? 10000;
    const fps = readBoundedNumber(telemetry?.fps, 0, 1000) ?? 60;
    const stabilityScore = readBoundedNumber(telemetry?.stabilityScore, 0, 100);
    const gravityConstant = readBoundedNumber(telemetry?.gravityConstant, 0, 100);
    const blackHoles = readBoundedNumber(telemetry?.blackHoles, 0, 1000);

    const diagnostics: string[] = [];
    if (stabilityScore !== null) {
      diagnostics.push(`Stability Index: ${Math.round(stabilityScore)}%`);
    }
    if (gravityConstant !== null) {
      diagnostics.push(`Gravity Constant: ${gravityConstant.toFixed(2)} G`);
    }
    if (blackHoles !== null && blackHoles > 0) {
      diagnostics.push(`Active Singularities: ${Math.round(blackHoles)}`);
    }

    const diagSummary = diagnostics.length > 0 ? ` (${diagnostics.join(', ')})` : '';
    const answer = `[AETHER Guardian Advisor] Simulation running at ${Math.round(fps)} FPS across ${Math.round(particleCount)} active celestial particles${diagSummary}. Query evaluated: "${sanitizedQuery}". Gravitational tensors ${stabilityScore !== null && stabilityScore < 50 ? 'show elevated tidal shear' : 'remain within equilibrium'}.`;

    res.json({
      success: true,
      query: sanitizedQuery,
      answer,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    next(err);
  }
});
