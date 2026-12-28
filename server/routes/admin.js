import express from 'express';
import { requireAdmin } from '../lib/auth.js';
import { adminAuthRouter } from './adminAuth.js';
import { adminCoreRouter } from './adminCore.js';
import { adminOrdersRouter } from './adminOrders.js';
import { adminContentRouter } from './adminContent.js';
import { adminSystemRouter } from './adminSystem.js';

export const adminRouter = express.Router();

// Public within the admin namespace: login, logout, invite acceptance.
adminRouter.use('/auth', adminAuthRouter);

// Everything below requires an active administrator session cookie.
adminRouter.use(requireAdmin);
adminRouter.use(adminCoreRouter);
adminRouter.use(adminOrdersRouter);
adminRouter.use(adminContentRouter);
adminRouter.use(adminSystemRouter);
