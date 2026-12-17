import type { Express } from "express";

export function registerPriceStatusRoute(app: Express) {
  app.get("/api/prices", (_req, res) => {
    res.json({ status: "unavailable", prices: [] });
  });
}
