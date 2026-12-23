const test = require("node:test");
const assert = require("node:assert/strict");
const {
  businessDaysElapsed,
  addBusinessDays,
  recommendFollowUp,
  buildFollowUpRecommendations,
} = require("../src/follow-up-intelligence");

test("counts business days and excludes weekends", () => {
  // Friday to the following Monday is one business day.
  assert.equal(businessDaysElapsed("2026-12-11", "2026-12-14"), 1);
});

test("recommends follow-up at exactly seven business days", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Submitted — awaiting response",
    applicationDate: "2026-12-07",
  }, "2026-12-16");

  assert.equal(result.priority, "Follow up");
  assert.equal(result.action, "Send a polite follow-up");
  assert.equal(result.elapsedBusinessDays, 7);
});

test("does not recommend follow-up before seven business days", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Interview completed",
    lastContact: "2026-12-14",
  }, "2026-12-17");

  assert.equal(result.priority, "Wait");
  assert.equal(result.elapsedBusinessDays, 3);
});

test("uses last contact instead of application date", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Submitted — awaiting response",
    applicationDate: "2026-12-01",
    lastContact: "2026-12-14",
  }, "2026-12-17");

  assert.equal(result.priority, "Wait");
  assert.equal(result.elapsedBusinessDays, 3);
});

test("explicit future follow-up date takes precedence over elapsed threshold", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Submitted — awaiting response",
    applicationDate: "2026-12-01",
    followUpDate: "2026-12-21",
  }, "2026-12-17");

  assert.equal(result.priority, "Wait");
  assert.match(result.action, /2026-12-21/);
});

test("explicit overdue follow-up date takes precedence", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Interview completed",
    applicationDate: "2026-12-01",
    followUpDate: "2026-12-15",
  }, "2026-12-17");

  assert.equal(result.priority, "Follow up");
  assert.equal(result.action, "Complete the overdue scheduled follow-up");
});

test("asks for a reference date when neither contact nor application date exists", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Submitted — awaiting response",
  }, "2026-12-17");

  assert.equal(result.priority, "Update record");
});

test("closed applications are excluded from recommendations", () => {
  const results = buildFollowUpRecommendations([
    { company: "Closed", status: "Rejected" },
    { company: "Active", status: "Submitted — awaiting response", applicationDate: "2026-12-07" },
  ], "2026-12-16");

  assert.equal(results.length, 1);
  assert.equal(results[0].company, "Active");
});

test("draft, unconfirmed submission, interview scheduling, offer, and status review have actions", () => {
  const cases = [
    ["Draft prepared — not confirmed sent", "Complete and submit the application"],
    ["Submission unconfirmed", "Verify whether the application was successfully submitted"],
    ["Interview invited / scheduling", "Respond and confirm interview arrangements"],
    ["Offer received", "Review the offer and respond"],
    ["Status to confirm", "Verify the application's current status"],
  ];

  for (const [status, expected] of cases) {
    const result = recommendFollowUp({ status }, "2026-12-17");
    assert.equal(result.action, expected);
  }
});
test("calculates the seventh business day and skips weekends", () => {
  assert.equal(addBusinessDays("2026-12-18", 7), "2026-12-29");
});

test("suggests the calculated threshold date while waiting", () => {
  const result = recommendFollowUp({
    status: "Submitted — awaiting response",
    lastContact: "2026-12-16",
  }, "2026-12-18");

  assert.equal(result.priority, "Wait");
  assert.equal(result.suggestedFollowUpDate, "2026-12-25");
});

test("suggests today when the threshold has passed on a business day", () => {
  const result = recommendFollowUp({
    status: "Submitted — awaiting response",
    applicationDate: "2026-12-07",
  }, "2026-12-18");

  assert.equal(result.priority, "Follow up");
  assert.equal(result.suggestedFollowUpDate, "2026-12-18");
});

test("moves an overdue suggestion from a weekend to the next business day", () => {
  const result = recommendFollowUp({
    status: "Interview completed",
    lastContact: "2026-12-07",
  }, "2026-12-20");

  assert.equal(result.suggestedFollowUpDate, "2026-12-21");
});

test("uses the existing scheduled date as the suggested date", () => {
  const result = recommendFollowUp({
    status: "Submitted — awaiting response",
    applicationDate: "2026-12-01",
    followUpDate: "2026-12-23",
  }, "2026-12-18");

  assert.equal(result.suggestedFollowUpDate, "2026-12-23");
});


test("keeps Did not reply visible for review instead of treating it as closed", () => {
  const result = recommendFollowUp({
    company: "Example",
    status: "Did not reply",
  }, "2026-12-23");

  assert.equal(result.priority, "Review");
  assert.equal(result.action, "Review whether one final follow-up is worthwhile");
});

test("does not recommend action for terminal statuses", () => {
  for (const status of ["Offer accepted", "Offer declined", "Rejected", "Withdrawn / closed"]) {
    const result = recommendFollowUp({ status }, "2026-12-23");
    assert.equal(result.priority, "None", status);
  }
});


test("follow-up overview uses calculated recommendation dates for due and upcoming actions", () => {
  const { formatFollowUpOverview } = require("../src/follow-up-intelligence");
  const recommendations = [
    {
      company: "Overdue Co.",
      role: "Intern",
      action: "Complete the overdue scheduled follow-up",
      suggestedFollowUpDate: "2026-12-22",
    },
    {
      company: "Today Co.",
      role: "QA Intern",
      action: "Send a polite follow-up",
      suggestedFollowUpDate: "2026-12-23",
    },
    {
      company: "Upcoming Co.",
      role: "IT Intern",
      action: "Wait until the scheduled follow-up",
      suggestedFollowUpDate: "2026-12-25",
    },
    {
      company: "Outside Window Co.",
      role: "Developer Intern",
      action: "Wait until the scheduled follow-up",
      suggestedFollowUpDate: "2026-12-31",
    },
    {
      company: "No Date Co.",
      role: "Intern",
      action: "Record the application date",
    },
  ];

  const summary = formatFollowUpOverview(recommendations, "2026-12-23");
  assert.match(summary, /OVERDUE/);
  assert.match(summary, /Overdue Co\./);
  assert.match(summary, /DUE TODAY/);
  assert.match(summary, /Today Co\./);
  assert.match(summary, /UPCOMING \(NEXT 7 DAYS\)/);
  assert.match(summary, /Upcoming Co\./);
  assert.doesNotMatch(summary, /Outside Window Co\./);
  assert.doesNotMatch(summary, /No Date Co\./);
});

test("follow-up overview reports empty only when no recommendation dates are within seven days", () => {
  const { formatFollowUpOverview } = require("../src/follow-up-intelligence");
  const summary = formatFollowUpOverview([
    { company: "Later Co.", suggestedFollowUpDate: "2027-01-10" },
    { company: "No Date Co." },
  ], "2026-12-23");

  assert.equal(summary, "No follow-ups due or upcoming within the next 7 days.");
});
