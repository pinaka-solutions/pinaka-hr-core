// =============================================================================
// Pinaka HR v1 — core flows against a real (migrated) MySQL database.
// Each run registers its own organizations, so it needs no pre-seeded data.
// Replaces upstream's auto-generated suites that depended on EmpCloud's private
// test-server data (org 5 etc.).
// =============================================================================
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Other suites in this worker overwrite these env vars (e.g. to /dev/null); pin the
// CI key paths before config is imported.
vi.hoisted(() => {
  process.env.RSA_PRIVATE_KEY_PATH = "./keys/private.pem";
  process.env.RSA_PUBLIC_KEY_PATH = "./keys/public.pem";
});
import { initDB, getDB, closeDB } from "../../db/connection.js";
import { register, login } from "../../services/auth/auth.service.js";
import { createUser, listUsers, getUser, deactivateUser } from "../../services/user/user.service.js";
import { createLeaveType } from "../../services/leave/leave-type.service.js";
import { initializeBalances, getBalances } from "../../services/leave/leave-balance.service.js";
import { applyLeave, approveLeave, rejectLeave } from "../../services/leave/leave-application.service.js";
import { checkIn, checkOut } from "../../services/attendance/attendance.service.js";
import { loadKeys, verifyAccessToken } from "../../services/oauth/jwt.service.js";

const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PASSWORD = "Str0ng!Passw0rd";

/** Next Monday at least a week ahead, plus `offset` days, as YYYY-MM-DD (UTC). */
function futureWeekday(offset = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7 + ((8 - d.getUTCDay()) % 7) + offset);
  return d.toISOString().slice(0, 10);
}

async function newOrg(tag: string) {
  const email = `admin-${tag}-${run}@example.test`;
  const res: any = await register({
    orgName: `Pinaka Test ${tag} ${run}`,
    firstName: "Admin",
    lastName: tag,
    email,
    password: PASSWORD,
    orgCountry: "IN",
    orgTimezone: "Asia/Kolkata",
  });
  return { orgId: Number(res.org.id), adminId: Number(res.user.id), email };
}

let A: { orgId: number; adminId: number; email: string };
let B: { orgId: number; adminId: number; email: string };
let employeeId: number;
const employeeEmail = `emp-${run}@example.test`;

beforeAll(async () => {
  loadKeys(); // the server does this at boot
  await initDB();
  A = await newOrg("A");
  B = await newOrg("B");
  const emp: any = await createUser(A.orgId, {
    first_name: "Asha",
    last_name: "Rao",
    email: employeeEmail,
    password: PASSWORD,
    role: "employee" as any,
    date_of_joining: "2024-01-01",
  } as any);
  employeeId = Number(emp.id);
});

afterAll(async () => {
  const db = getDB();
  // Org deletes cascade to most tables; ignore leftovers in the throwaway test DB.
  await db("organizations").whereIn("id", [A?.orgId, B?.orgId].filter(Boolean)).delete().catch(() => {});
  await closeDB();
});

describe("auth", () => {
  it("logs in with the right password and issues a verifiable RS256 token", async () => {
    const res: any = await login({ email: employeeEmail, password: PASSWORD });
    const access = res.tokens.access_token ?? res.tokens.accessToken;
    const claims: any = verifyAccessToken(access);
    expect(Number(claims.sub)).toBe(employeeId);
    expect(Number(claims.org_id)).toBe(A.orgId);
  });

  it("rejects a wrong password", async () => {
    await expect(login({ email: employeeEmail, password: "wrong-password" })).rejects.toThrow(/invalid email or password/i);
  });

  it("rejects a forged token", () => {
    expect(() => verifyAccessToken("eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.")).toThrow();
  });
});

describe("tenant isolation", () => {
  it("never lists or returns another organization's employees", async () => {
    const listB: any = await listUsers(B.orgId, { perPage: 500 });
    const rows = listB.users ?? listB.data ?? listB;
    expect(rows.map((u: any) => Number(u.id))).not.toContain(employeeId);
    await expect(getUser(B.orgId, employeeId)).rejects.toThrow();
  });
});

describe("leave", () => {
  let leaveTypeId: number;

  beforeAll(async () => {
    const lt: any = await createLeaveType(A.orgId, {
      name: "Casual Leave",
      code: `CL${run.slice(-6)}`,
      annual_quota: 12,
      is_paid: true,
      requires_approval: true,
      allowed_during_probation: true,
    } as any);
    leaveTypeId = Number(lt.id);
    await initializeBalances(A.orgId);
  });

  const balanceFor = async () =>
    (await getBalances(A.orgId, employeeId)).find((b: any) => Number(b.leave_type_id) === leaveTypeId) as any;

  it("gives the employee the annual quota", async () => {
    expect(Number((await balanceFor()).total_allocated)).toBe(12);
  });

  it("deducts approved leave from the balance", async () => {
    const day = futureWeekday();
    const app: any = await applyLeave(A.orgId, employeeId, {
      leave_type_id: leaveTypeId, start_date: day, end_date: day, days_count: 1, is_half_day: false, reason: "Family function",
    });
    await approveLeave(A.orgId, A.adminId, Number(app.id), "ok");
    const bal = await balanceFor();
    expect(Number(bal.total_used)).toBe(1);
    expect(Number(bal.balance)).toBe(11);
  });

  it("refuses overlapping leave", async () => {
    const day = futureWeekday();
    await expect(
      applyLeave(A.orgId, employeeId, {
        leave_type_id: leaveTypeId, start_date: day, end_date: day, days_count: 1, is_half_day: false, reason: "Again",
      }),
    ).rejects.toThrow();
  });

  it("does not deduct rejected leave", async () => {
    const day = futureWeekday(1);
    const app: any = await applyLeave(A.orgId, employeeId, {
      leave_type_id: leaveTypeId, start_date: day, end_date: day, days_count: 1, is_half_day: false, reason: "Trip",
    });
    await rejectLeave(A.orgId, A.adminId, Number(app.id), "busy");
    expect(Number((await balanceFor()).total_used)).toBe(1);
  });

  it("does not let an employee approve their own leave", async () => {
    const day = futureWeekday(2);
    const app: any = await applyLeave(A.orgId, employeeId, {
      leave_type_id: leaveTypeId, start_date: day, end_date: day, days_count: 1, is_half_day: false, reason: "Self",
    });
    await expect(approveLeave(A.orgId, employeeId, Number(app.id), "me")).rejects.toThrow();
  });
});

describe("attendance", () => {
  it("keeps one record per day across punches", async () => {
    const inRec: any = await checkIn(A.orgId, employeeId, { source: "dashboard" } as any);
    expect(inRec.check_in).toBeTruthy();
    // Punch model: a second check-in the same day reuses the day's record.
    const again: any = await checkIn(A.orgId, employeeId, { source: "dashboard" } as any);
    expect(again.id).toBe(inRec.id);
    const outRec: any = await checkOut(A.orgId, employeeId, { source: "dashboard" } as any);
    expect(outRec.id).toBe(inRec.id);
    expect(new Date(outRec.check_out).getTime()).toBeGreaterThanOrEqual(new Date(outRec.check_in).getTime());
    const rows = await getDB()("attendance_records").where({ organization_id: A.orgId, user_id: employeeId, date: inRec.date });
    expect(rows).toHaveLength(1);
  });
});

describe("deactivation", () => {
  it("blocks login for a deactivated employee", async () => {
    const tmpEmail = `leaver-${run}@example.test`;
    const u: any = await createUser(A.orgId, {
      first_name: "Leaving", last_name: "User", email: tmpEmail, password: PASSWORD, role: "employee" as any,
    } as any);
    await deactivateUser(A.orgId, Number(u.id), A.adminId as any);
    await expect(login({ email: tmpEmail, password: PASSWORD })).rejects.toThrow(/deactivated|invalid/i);
  });
});
