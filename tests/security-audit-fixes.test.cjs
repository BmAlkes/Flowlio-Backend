const { test } = require("node:test");
const assert = require("node:assert/strict");

const { isUploadableString } = require("../src/utils/cloudinary.util");
const { resolveAutomationOrg } = require("../src/modules/automations/automation-org");
const { canAccessTicket } = require("../src/controllers/support ticket/ticket-access");
const { orderMatchesPackage } = require("../src/controllers/ai/tokenTopup.controller");

test("uploads from request strings accept only data URIs and http(s) URLs, never server paths", () => {
  assert.equal(isUploadableString("data:image/png;base64,iVBORw0KGgo="), true);
  assert.equal(isUploadableString("data:application/pdf;base64,JVBERi0="), true);
  assert.equal(isUploadableString("https://res.cloudinary.com/x/image.png"), true);
  for (const path of ["/proc/self/environ", "../.env", "C:\\app\\.env", "file:///etc/passwd", "data:text/plain,hi", ""]) {
    assert.equal(isUploadableString(path), false, path);
  }
});

test("automation requests act on the caller's organization unless a super admin names one", () => {
  const owner = { user: { organizationId: "org-a" } };
  assert.deepEqual(resolveAutomationOrg(owner, undefined), { allowed: true, organizationId: "org-a" });
  assert.deepEqual(resolveAutomationOrg(owner, "org-a"), { allowed: true, organizationId: "org-a" });
  assert.deepEqual(resolveAutomationOrg(owner, "org-b"), { allowed: false });
  const superAdmin = { user: { isSuperAdmin: true, organizationId: "org-x" } };
  assert.deepEqual(resolveAutomationOrg(superAdmin, "org-b"), { allowed: true, organizationId: "org-b" });
  assert.deepEqual(resolveAutomationOrg(superAdmin, undefined), { allowed: true, organizationId: undefined });
});

test("support tickets are reachable only by the super admin, the submitter, the assignee or the organization (internal)", () => {
  const ticket = { submittedby: "u-sub", assignedto: "u-asg", client: "org-a", destination: "platform" };
  assert.equal(canAccessTicket({ id: "x", role: "superadmin" }, ticket), true);
  assert.equal(canAccessTicket({ id: "u-sub", role: "user", organizationId: "org-a" }, ticket), true);
  assert.equal(canAccessTicket({ id: "u-asg", role: "subadmin" }, ticket), true);
  assert.equal(canAccessTicket({ id: "u-other", role: "user", organizationId: "org-a" }, ticket), false);
  assert.equal(canAccessTicket({ id: "u-other", role: "subadmin", organizationId: "org-a" }, ticket), true);
  assert.equal(canAccessTicket({ id: "u-other", role: "viewer", organizationId: "org-b" }, ticket), false);
  const internal = { ...ticket, destination: "internal" };
  assert.equal(canAccessTicket({ id: "u-other", role: "user", organizationId: "org-a" }, internal), true);
  assert.equal(canAccessTicket({ id: "u-other", role: "client", organizationId: "org-b" }, internal), false);
});

test("an AI token order counts only for its own organization, package, price and currency", () => {
  const pkg = { id: "pack-1", price: "9.99", currency: "USD" };
  const unit = (orgId, packageId, value = "9.99", currency = "USD") => ({
    custom_id: JSON.stringify({ orgId, packageId }),
    amount: { value, currency_code: currency },
  });
  assert.equal(orderMatchesPackage(unit("org-a", "pack-1"), "org-a", pkg), true);
  assert.equal(orderMatchesPackage(unit("org-b", "pack-1"), "org-a", pkg), false);
  assert.equal(orderMatchesPackage(unit("org-a", "pack-3"), "org-a", pkg), false);
  assert.equal(orderMatchesPackage(unit("org-a", "pack-1", "0.01"), "org-a", pkg), false);
  assert.equal(orderMatchesPackage(unit("org-a", "pack-1", "9.99", "BRL"), "org-a", pkg), false);
  assert.equal(orderMatchesPackage({ custom_id: "not json", amount: { value: "9.99", currency_code: "USD" } }, "org-a", pkg), false);
  assert.equal(orderMatchesPackage(undefined, "org-a", pkg), false);
});
