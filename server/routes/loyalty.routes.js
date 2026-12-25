import { Router } from 'express';
import {
  goldCodeParamsSchema,
  idParamSchema,
  loyaltyAdjustSchema,
  loyaltyQuerySchema,
  loyaltyReferralParamsSchema,
  loyaltyReferralSchema,
  loyaltyRulesSchema,
  loyaltyTicketSchema,
  loyaltyTicketUseSchema,
  loyaltyTicketsQuerySchema,
  raffleClientParamsSchema,
  raffleClientSchema,
  raffleDeliveredSchema,
  raffleDrawSchema,
  raffleReplaceSchema,
  raffleSchema,
} from '../../shared/schemas.js';
import { validate } from '../middleware/index.js';
import {
  addReferral,
  adjustCard,
  cancelTicket,
  getCard,
  getTicket,
  issueTicket,
  listCards,
  listTickets,
  removeReferral,
  setTicketUsed,
  updateRules,
} from '../services/loyalty.service.js';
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
const byCode = validate(goldCodeParamsSchema, 'params');
const byClient = validate(raffleClientParamsSchema, 'params');

export const loyaltyRouter = Router();

loyaltyRouter.get('/', validate(loyaltyQuerySchema, 'query'), async (req, res) => {
  res.json(await listCards(req.valid.query));
});

loyaltyRouter.put('/rules', validate(loyaltyRulesSchema), async (req, res) => {
  res.json({ rules: await updateRules(req.valid.body) });
});

loyaltyRouter.get('/tickets', validate(loyaltyTicketsQuerySchema, 'query'), async (req, res) => {
  res.json(await listTickets(req.valid.query));
});

loyaltyRouter.get('/tickets/:code', byCode, async (req, res) => {
  res.json(await getTicket(req.valid.params.code));
});

loyaltyRouter.patch('/tickets/:code', byCode, validate(loyaltyTicketUseSchema), async (req, res) => {
  res.json(await setTicketUsed(req.valid.params.code, req.valid.body.used, req.admin));
});

loyaltyRouter.post('/tickets/:code/cancel', byCode, async (req, res) => {
  res.json(await cancelTicket(req.valid.params.code, req.admin));
});

loyaltyRouter.get('/:id', byId, async (req, res) => {
  res.json(await getCard(req.valid.params.id));
});

loyaltyRouter.post('/:id/tickets', byId, validate(loyaltyTicketSchema), async (req, res) => {
  res.status(201).json(await issueTicket(req.valid.params.id, req.valid.body, req.admin));
});

loyaltyRouter.post('/:id/referrals', byId, validate(loyaltyReferralSchema), async (req, res) => {
  res.status(201).json(await addReferral(req.valid.params.id, req.valid.body.clientId));
});

loyaltyRouter.delete('/:id/referrals/:clientId', validate(loyaltyReferralParamsSchema, 'params'), async (req, res) => {
  res.json(await removeReferral(req.valid.params.id, req.valid.params.clientId));
});

loyaltyRouter.post('/:id/adjust', byId, validate(loyaltyAdjustSchema), async (req, res) => {
  res.status(201).json(await adjustCard(req.valid.params.id, req.valid.body, req.admin));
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
