// =============================================================================
// Pinaka HR v1 — paid seats: a subscription's seat count is a hard limit.
// Self-contained: creates its own org, users and module row.
// =============================================================================
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Other suites in this worker overwrite these env vars (e.g. to /dev/null); pin the
// CI key paths before config is imported.
vi.hoisted(() => {
  process.env.RSA_PRIVATE_KEY_PATH = "./keys/private.pem";
  process.env.RSA_PUBLIC_KEY_PATH = "./keys/public.pem";
});
import { initDB, getDB, closeDB } from "../../db/connection.js";
import { register } from "../../services/auth/auth.service.js";
import { createUser } from "../../services/user/user.service.js";
import { createSubscription } from "../../services/subscription/subscription.service.js";
import { enableUserForModule, disableUserForModule } from "../../services/module/module-sync.service.js";
import { loadKeys } from "../../services/oauth/jwt.service.js";

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
let orgId: number;
let adminId: number;
let moduleId: number;
const userIds: number[] = [];

beforeAll(async () => {
  loadKeys(); // register() issues tokens
  await initDB();
  const db = getDB();
  const res: any = await register({
    orgName: `Pinaka Seats ${run}`, firstName: "Admin", lastName: "Seats",
    email: `seats-${run}@example.test`, password: "Str0ng!Passw0rd",
  });
  orgId = Number(res.org.id);
  adminId = Number(res.user.id);
  // No api_url, so enabling a seat never calls out to a module server.
  [moduleId] = await db("modules").insert({
    name: `Test Module ${run}`, slug: `pinaka-test-${run}`, description: "test", base_url: "http://localhost",
    is_active: true, created_at: new Date(), updated_at: new Date(),
  });
  for (const n of [1, 2, 3]) {
    const u: any = await createUser(orgId, {
      first_name: "Seat", last_name: `User${n}`, email: `seat${n}-${run}@example.test`, role: "employee" as any,
    } as any);
    userIds.push(Number(u.id));
  }
  await createSubscription(orgId, { module_id: moduleId, plan_tier: "basic", total_seats: 2, billing_cycle: "monthly", trial_days: 0 } as any);
});

afterAll(async () => {
  const db = getDB();
  await db("org_module_seats").where({ organization_id: orgId }).delete().catch(() => {});
  await db("org_subscriptions").where({ organization_id: orgId }).delete().catch(() => {});
  await db("modules").where({ id: moduleId }).delete().catch(() => {});
  await db("organizations").where({ id: orgId }).delete().catch(() => {});
  await closeDB();
});

const used = async () =>
  Number((await getDB()("org_subscriptions").where({ organization_id: orgId, module_id: moduleId }).first()).used_seats);

describe("module seats", () => {
  it("assigns seats up to the purchased count", async () => {
    await enableUserForModule(orgId, moduleId, userIds[0], adminId);
    await enableUserForModule(orgId, moduleId, userIds[1], adminId);
    expect(await used()).toBe(2);
  });

  it("refuses a seat beyond the purchased count", async () => {
    await expect(enableUserForModule(orgId, moduleId, userIds[2], adminId)).rejects.toThrow(/seat limit/i);
    expect(await used()).toBe(2);
  });

  it("refuses assigning the same user twice", async () => {
    await expect(enableUserForModule(orgId, moduleId, userIds[0], adminId)).rejects.toThrow();
  });

  it("frees the seat when a user is removed", async () => {
    await disableUserForModule(orgId, moduleId, userIds[0]);
    expect(await used()).toBe(1);
    await enableUserForModule(orgId, moduleId, userIds[2], adminId);
    expect(await used()).toBe(2);
  });
});
