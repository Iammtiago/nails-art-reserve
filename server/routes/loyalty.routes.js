import { Router } from 'express';
import {
  idParamSchema,
  loyaltyAdjustSchema,
  loyaltyMoveParamsSchema,
  loyaltyQuerySchema,
  loyaltyRulesSchema,
  raffleClientParamsSchema,
  raffleClientSchema,
  raffleDeliveredSchema,
  raffleDrawSchema,
  raffleReplaceSchema,
  raffleSchema,
} from '../../shared/schemas.js';
import { validate } from '../middleware/index.js';
import { adjustCard, getCard, listCards, redeemCard, undoRedeem, updateRules } from '../services/loyalty.service.js';
import {
  addEntry,
  cancelRaffle,
  createRaffle,
  drawRaffle,
  getRaffle,
  listRaffles,
  removeEntry,
  replaceWinner,
  setDelivered,
  updateRaffle,
} from '../services/raffle.service.js';

// Beta. Mounted under /api/admin, so everything here is already behind requireAdmin.

const byId = validate(idParamSchema, 'params');
const byClient = validate(raffleClientParamsSchema, 'params');

export const loyaltyRouter = Router();

loyaltyRouter.get('/', validate(loyaltyQuerySchema, 'query'), async (req, res) => {
  res.json(await listCards(req.valid.query));
});

loyaltyRouter.put('/rules', validate(loyaltyRulesSchema), async (req, res) => {
  res.json({ rules: await updateRules(req.valid.body) });
});

loyaltyRouter.get('/:id', byId, async (req, res) => {
  res.json(await getCard(req.valid.params.id));
});

loyaltyRouter.post('/:id/redeem', byId, async (req, res) => {
  res.status(201).json(await redeemCard(req.valid.params.id, req.admin));
});

loyaltyRouter.post('/:id/adjust', byId, validate(loyaltyAdjustSchema), async (req, res) => {
  res.status(201).json(await adjustCard(req.valid.params.id, req.valid.body, req.admin));
});

loyaltyRouter.post('/:id/moves/:moveId/undo', validate(loyaltyMoveParamsSchema, 'params'), async (req, res) => {
  res.status(201).json(await undoRedeem(req.valid.params.id, req.valid.params.moveId, req.admin));
});

export const rafflesRouter = Router();

rafflesRouter.get('/', async (_req, res) => {
  res.json(await listRaffles());
});

rafflesRouter.post('/', validate(raffleSchema), async (req, res) => {
  res.status(201).json(await createRaffle(req.valid.body));
});

rafflesRouter.get('/:id', byId, async (req, res) => {
  res.json(await getRaffle(req.valid.params.id));
});

rafflesRouter.put('/:id', byId, validate(raffleSchema), async (req, res) => {
  res.json(await updateRaffle(req.valid.params.id, req.valid.body));
});

rafflesRouter.post('/:id/cancel', byId, async (req, res) => {
  res.json(await cancelRaffle(req.valid.params.id));
});

rafflesRouter.post('/:id/entries', byId, validate(raffleClientSchema), async (req, res) => {
  res.status(201).json(await addEntry(req.valid.params.id, req.valid.body.clientId));
});

rafflesRouter.delete('/:id/entries/:clientId', byClient, async (req, res) => {
  res.json(await removeEntry(req.valid.params.id, req.valid.params.clientId));
});

rafflesRouter.post('/:id/draw', byId, validate(raffleDrawSchema), async (req, res) => {
  res.json(await drawRaffle(req.valid.params.id, req.valid.body, req.admin));
});

rafflesRouter.post('/:id/winners/:clientId/replace', byClient, validate(raffleReplaceSchema), async (req, res) => {
  res.json(await replaceWinner(req.valid.params.id, req.valid.params.clientId, req.valid.body));
});

rafflesRouter.patch('/:id/winners/:clientId', byClient, validate(raffleDeliveredSchema), async (req, res) => {
  res.json(await setDelivered(req.valid.params.id, req.valid.params.clientId, req.valid.body));
});
