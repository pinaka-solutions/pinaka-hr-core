// Seat webhook must fail closed and use the reporting module's own key.
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const getModuleSyncKey = vi.fn();
const handleModuleSeatWebhook = vi.fn();
vi.mock("../services/module/module-sync.service.js", () => ({ getModuleSyncKey, handleModuleSeatWebhook }));
vi.mock("../api/middleware/auth.middleware.js", () => ({ authenticate: (_q: any, _s: any, n: any) => n() }));
vi.mock("../api/middleware/rbac.middleware.js", () => ({ requirePermission: () => (_q: any, _s: any, n: any) => n() }));

const { default: router } = await import("../api/routes/subscription.routes.js");
const app = express().use(express.json()).use("/s", router);
const body = { module_slug: "emp-payroll", empcloud_user_id: 1, organization_id: 1, action: "add" };
const post = (key?: string) => {
  const r = request(app).post("/s/seat-webhook").send(body);
  return key ? r.set("x-api-key", key) : r;
};

describe("POST /subscriptions/seat-webhook", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects when no key is configured (upstream let anyone through)", async () => {
    getModuleSyncKey.mockResolvedValue("");
    expect((await post("anything")).status).toBe(500);
    expect(handleModuleSeatWebhook).not.toHaveBeenCalled();
  });

  it("rejects a wrong or missing key", async () => {
    getModuleSyncKey.mockResolvedValue("payroll-secret");
    expect((await post("other-module-secret")).status).toBe(401);
    expect((await post()).status).toBe(401);
    expect(handleModuleSeatWebhook).not.toHaveBeenCalled();
  });

  it("accepts the reporting module's own key", async () => {
    getModuleSyncKey.mockResolvedValue("payroll-secret");
    expect((await post("payroll-secret")).status).toBe(200);
    expect(getModuleSyncKey).toHaveBeenCalledWith({ slug: "emp-payroll" });
    expect(handleModuleSeatWebhook).toHaveBeenCalledOnce();
  });
});
