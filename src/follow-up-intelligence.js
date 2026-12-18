const FOLLOW_UP_THRESHOLD = 7;

const CLOSED_STATUSES = new Set([
  "Offer accepted",
  "Offer declined",
  "Rejected",
  "Withdrawn / closed",
]);

const SEVEN_DAY_STATUSES = new Set([
  "Submitted — awaiting response",
  "Interview completed",
]);

function businessDaysElapsed(startDate, endDate) {
  if (!startDate || !endDate || startDate >= endDate) return 0;

  const current = new Date(`${startDate.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(current.getTime()) || Number.isNaN(end.getTime())) return 0;

  let count = 0;
  current.setUTCDate(current.getUTCDate() + 1);

  while (current <= end) {
    const day = current.getUTCDay();
    if (day !== 0 && day !== 6) count++;
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return count;
}

function daysUntil(date, today) {
  const target = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  const current = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(target) || Number.isNaN(current)) return null;
  return Math.round((target - current) / 86400000);
}

function recommendFollowUp(application, today) {
  const {
    company = "Unnamed application",
    role = "",
    status = "Status missing",
    nextAction = "",
    followUpDate = "",
    lastContact = "",
    applicationDate = "",
  } = application;

  const base = { company, role, status };

  // An explicitly scheduled follow-up always takes precedence over the
  // general status-based waiting rules.
  if (followUpDate) {
    const remaining = daysUntil(followUpDate, today);
    if (remaining === null) {
      return {
        ...base,
        action: "Check the recorded follow-up date",
        reason: "The scheduled follow-up date is invalid.",
        priority: "Review",
      };
    }
    if (remaining > 0) {
      return {
        ...base,
        action: `Wait until the scheduled follow-up on ${followUpDate}`,
        reason: `A follow-up is already scheduled in ${remaining} calendar day(s).`,
        priority: "Wait",
        followUpDate,
      };
    }
    return {
      ...base,
      action: remaining < 0
        ? "Complete the overdue scheduled follow-up"
        : "Complete the scheduled follow-up today",
      reason: remaining < 0
        ? `The scheduled follow-up date was ${Math.abs(remaining)} calendar day(s) ago.`
        : "The scheduled follow-up is due today.",
      priority: "Follow up",
      followUpDate,
    };
  }

  if (status === "Draft prepared — not confirmed sent") {
    return {
      ...base,
      action: nextAction || "Complete and submit the application",
      reason: "The application is still marked as a draft.",
      priority: "Action needed",
    };
  }

  if (status === "Submission unconfirmed") {
    return {
      ...base,
      action: "Verify whether the application was successfully submitted",
      reason: "There is no confirmation that the application was submitted.",
      priority: "Verify",
    };
  }

  if (status === "Interview invited / scheduling") {
    return {
      ...base,
      action: nextAction || "Respond and confirm interview arrangements",
      reason: "An interview invitation or scheduling step needs a response.",
      priority: "Action needed",
    };
  }

  if (status === "Offer received") {
    return {
      ...base,
      action: nextAction || "Review the offer and respond",
      reason: "An offer is awaiting a decision or response.",
      priority: "Action needed",
    };
  }

  if (status === "Status to confirm") {
    return {
      ...base,
      action: "Verify the application's current status",
      reason: "The tracker does not have a confirmed current status.",
      priority: "Verify",
    };
  }

  if (status === "Did not reply") {
    return {
      ...base,
      action: "Review whether one final follow-up is worthwhile",
      reason: "The company has not replied; decide whether to close the application.",
      priority: "Review",
    };
  }

  if (CLOSED_STATUSES.has(status)) {
    return {
      ...base,
      action: "No action",
      reason: "The application is already in a closed or completed state.",
      priority: "None",
    };
  }

  if (SEVEN_DAY_STATUSES.has(status)) {
    const referenceDate = lastContact || applicationDate;
    if (!referenceDate) {
      return {
        ...base,
        action: "Record the application date or last contact date",
        reason: "The system cannot calculate the 7-business-day waiting period without a reference date.",
        priority: "Update record",
      };
    }

    const elapsed = businessDaysElapsed(referenceDate, today);
    if (elapsed >= FOLLOW_UP_THRESHOLD) {
      return {
        ...base,
        action: "Send a polite follow-up",
        reason: `No contact is recorded in ${elapsed} business days; the threshold is ${FOLLOW_UP_THRESHOLD}.`,
        priority: "Follow up",
        elapsedBusinessDays: elapsed,
        referenceDate,
      };
    }

    return {
      ...base,
      action: "Wait before following up",
      reason: `${elapsed} of ${FOLLOW_UP_THRESHOLD} business days have elapsed since the last recorded contact or application date.`,
      priority: "Wait",
      elapsedBusinessDays: elapsed,
      referenceDate,
    };
  }

  return {
    ...base,
    action: "Review application record",
    reason: "No recommendation rule is defined for this status yet.",
    priority: "Review",
  };
}

function buildFollowUpRecommendations(applications, today) {
  return applications
    .map((application) => recommendFollowUp(application, today))
    .filter((recommendation) => recommendation.priority !== "None")
    .sort((a, b) => {
      const order = {
        "Follow up": 0,
        "Action needed": 1,
        "Verify": 2,
        "Update record": 3,
        "Review": 4,
        "Wait": 5,
      };
      return (order[a.priority] ?? 6) - (order[b.priority] ?? 6);
    });
}

function formatFollowUpRecommendations(recommendations) {
  if (recommendations.length === 0) {
    return "No applications currently require a follow-up recommendation.";
  }

  return recommendations.map((item) => [
    `• ${item.company} — ${item.role || "Role not specified"}`,
    `  Status: ${item.status}`,
    `  Recommendation: ${item.action}`,
    `  Reason: ${item.reason}`,
  ].join("\n")).join("\n\n");
}

module.exports = {
  FOLLOW_UP_THRESHOLD,
  businessDaysElapsed,
  recommendFollowUp,
  buildFollowUpRecommendations,
  formatFollowUpRecommendations,
};
