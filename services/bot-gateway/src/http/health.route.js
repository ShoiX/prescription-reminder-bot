import { Router } from 'express';

/**
 * Builds a liveness health-check route.
 * @returns {import('express').Router} router responding 200 OK on GET /.
 */
export function createHealthRoute() {
  const router = Router();
  router.get('/', (_req, res) => res.sendStatus(200));
  return router;
}
