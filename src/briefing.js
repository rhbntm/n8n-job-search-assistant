const { buildFollowUpRecommendations, formatFollowUpRecommendations } = require("./follow-up-intelligence");
const { buildDiscordMessages } = require("./discord-embeds");

const NOTION_API_KEY = process.env.NOTION_API_KEY;
const NOTION_DATA_SOURCE_ID = process.env.NOTION_DATA_SOURCE_ID;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

if (!NOTION_API_KEY || !NOTION_DATA_SOURCE_ID || !DISCORD_WEBHOOK_URL) {
  throw new Error("Missing required environment variables.");
}

const NOTION_VERSION = "2025-09-03";
const TIME_ZONE = "Asia/Manila";

const STATUSES = [
  "Draft prepared — not confirmed sent",
  "Submission unconfirmed",
  "Submitted — awaiting response",
  "Interview invited / scheduling",
  "Interview completed",
  "Offer received",
  "Offer accepted",
  "Offer declined",
  "Rejected",
  "Withdrawn / closed",
  "Status to confirm",
  "Did not reply",
];

async function getAllApplications() {
  const pages = [];
  let nextCursor;

  do {
    const response = await fetch(
      `https://api.notion.com/v1/data_sources/${NOTION_DATA_SOURCE_ID}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${NOTION_API_KEY}`,
          "Notion-Version": NOTION_VERSION,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 100,
          ...(nextCursor ? { start_cursor: nextCursor } : {}),
        }),
      },
    );

    if (!response.ok) {
      throw new Error(
        `Notion API error (${response.status}): ${await response.text()}`,
      );
    }

    const data = await response.json();

    // Validate the API response structure.
    if (!data || !Array.isArray(data.results)) {
      throw new Error("Invalid Notion API response: expected a results array.");
    }

    if (typeof data.has_more !== "boolean") {
      throw new Error(
        "Invalid Notion API response: has_more must be a boolean.",
      );
    }

    // Validate individual application records.
    for (const [index, page] of data.results.entries()) {
      if (
        !page ||
        typeof page !== "object" ||
        !page.properties ||
        typeof page.properties !== "object" ||
        Array.isArray(page.properties)
      ) {
        throw new Error(
          `Invalid Notion application record at batch index ${index}.`,
        );
      }
    }

    // Prevent incomplete pagination.
    if (data.has_more && !data.next_cursor) {
      throw new Error(
        "Notion pagination error: has_more is true but next_cursor is missing.",
      );
    }

    pages.push(...data.results);
    nextCursor = data.has_more ? data.next_cursor : undefined;
  } while (nextCursor);

  return pages;
}

function getText(property) {
  if (!property) return "";

  const value = property[property.type];

  if (Array.isArray(value)) {
    return value
      .map((item) => item.plain_text ?? item.name ?? item.text?.content ?? "")
      .join("");
  }

  if (value && typeof value === "object") {
    return value.name ?? value.plain_text ?? value.content ?? "";
  }

  return typeof value === "string" ? value : "";
}


function getDate(property, propertyName) {
  const value = property?.date?.start;

  if (!value) return "";

  const datePart = value.slice(0, 10);

  const parsedDate = new Date(`${datePart}T00:00:00Z`);

  const isValid =
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    !Number.isNaN(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === datePart;

  if (!isValid) {
    console.warn(
      `Invalid date in Notion property "${propertyName}". Treating it as missing.`
    );
    return "";
  }

  return value;
}


function getManilaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
  }).format(new Date());
}

function getDaysUntil(date, today) {
  const target = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  return Math.round((target - current) / 86400000);
}

function getBusinessDaysElapsed(startDate, endDate) {
  if (!startDate || !endDate) return 0;

  const start = new Date(`${startDate.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 0;
  }

  let count = 0;
  const current = new Date(start);
  current.setUTCDate(current.getUTCDate() + 1);

  while (current <= end) {
    const day = current.getUTCDay();

    if (day !== 0 && day !== 6) {
      count++;
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return count;
}

function buildApplicationSummary(pages) {
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]));

  let unclassified = 0;

  for (const page of pages) {
    const status = getText(page.properties["Status"]);

    if (Object.hasOwn(counts, status)) {
      counts[status]++;
    } else {
      unclassified++;
    }
  }

  const lines = STATUSES.map((status) => `• ${status}: ${counts[status]}`);

  if (unclassified > 0) {
    lines.push(`• Unclassified / missing status: ${unclassified}`);
  }

  return [
    "APPLICATION PIPELINE",
    `Total applications: ${pages.length}`,
    ...lines,
  ].join("\n");
}

function buildFollowUpSummary(pages, today) {
  const followUps = pages
    .map((page) => {
      const properties = page.properties;

      const company =
        getText(properties["Company / Program"]) || "Unnamed application";

      const role = getText(properties["Role"]);
      const nextAction = getText(properties["Next Action"]);
      const followUpDate = getDate(
        properties["Next Follow-up"],
        "Next Follow-up",
      );

      if (!followUpDate) return null;

      const daysUntil = getDaysUntil(followUpDate, today);

      if (daysUntil > 7) return null;

      return {
        company,
        role,
        nextAction,
        followUpDate,
        daysUntil,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.daysUntil - b.daysUntil);

  const sections = [
    ["OVERDUE", followUps.filter((item) => item.daysUntil < 0)],
    ["DUE TODAY", followUps.filter((item) => item.daysUntil === 0)],
    ["UPCOMING (NEXT 7 DAYS)", followUps.filter((item) => item.daysUntil > 0)],
  ];

  const message = sections
    .filter(([, entries]) => entries.length > 0)
    .map(([title, entries]) => {
      const lines = entries.map((item) => {
        const timing =
          item.daysUntil < 0
            ? `${Math.abs(item.daysUntil)} day(s) overdue`
            : item.daysUntil === 0
              ? "Today"
              : `In ${item.daysUntil} day(s)`;

        return [
          `• ${item.company} (${item.role || "Role not specified"})`,
          `  ${timing} — ${item.followUpDate}`,
          `  Action: ${item.nextAction || "No action specified"}`,
        ].join("\n");
      });

      return `${title}\n${lines.join("\n")}`;
    })
    .join("\n\n");

  return message || "No follow-ups due or upcoming within the next 7 days.";
}

function buildMissingFollowUpSummary(pages) {
  const closedStatuses = new Set([
    "Offer accepted",
    "Offer declined",
    "Rejected",
    "Withdrawn / closed",
    "Did not reply",
  ]);

  const groups = {};

  for (const page of pages) {
    const properties = page.properties;
    const status = getText(properties["Status"]) || "Status missing";
    const followUpDate = getDate(
      properties["Next Follow-up"],
      "Next Follow-up"
    );

    if (followUpDate || closedStatuses.has(status)) continue;

    const company =
      getText(properties["Company / Program"]) || "Unnamed application";

    const role = getText(properties["Role"]) || "Role not specified";

    if (!groups[status]) {
      groups[status] = [];
    }

    groups[status].push(`• ${company} — ${role}`);
  }

  const entries = Object.entries(groups);

  if (entries.length === 0) {
    return "All active applications have a follow-up date.";
  }

  return entries
    .map(
      ([status, applications]) =>
        `**${status} (${applications.length})**\n${applications.join("\n")}`,
    )
    .join("\n\n");
}

function buildStaleApplicationsSummary(pages, today) {
  const closedStatuses = new Set([
    "Offer accepted",
    "Offer declined",
    "Rejected",
    "Withdrawn / closed",
    "Did not reply",
  ]);

  const staleApplications = pages
    .map((page) => {
      const properties = page.properties;
      const status = getText(properties["Status"]);

      if (closedStatuses.has(status)) return null;

      const lastContact = getDate(
        properties["Last Contact"],
        "Last Contact"
      );

      const applicationDate = getDate(
        properties["Application Date"],
        "Application Date"
      );
      const referenceDate = lastContact || applicationDate;

      if (!referenceDate) return null;

      const businessDays = getBusinessDaysElapsed(referenceDate, today);

      if (businessDays < 7) return null;

      return {
        company:
          getText(properties["Company / Program"]) || "Unnamed application",
        role: getText(properties["Role"]) || "Role not specified",
        status: status || "Status missing",
        referenceDate,
        businessDays,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.businessDays - a.businessDays);

  if (staleApplications.length === 0) {
    return "No active applications have been inactive for 7 or more business days.";
  }

  return [
    `Stale applications: ${staleApplications.length}`,
    ...staleApplications.map(
      (item) =>
        `• ${item.company} — ${item.role}\n  Status: ${item.status}\n  Last update: ${item.referenceDate} (${item.businessDays} business days ago)`,
    ),
  ].join("\n\n");
}

async function sendToDiscord(embeds, today) {
  const publishUrl = process.env.CLOUDFLARE_PUBLISH_URL;
  const publishSecret = process.env.CLOUDFLARE_PUBLISH_SECRET;

  if (!publishUrl || !publishSecret) {
    throw new Error("Missing CLOUDFLARE_PUBLISH_URL or CLOUDFLARE_PUBLISH_SECRET.");
  }

  const pages = buildDiscordMessages(embeds);
  const response = await fetch(publishUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${publishSecret}`,
    },
    body: JSON.stringify({
      content: `JOB SEARCH DAILY BRIEFING — ${today}`,
      pages,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Cloudflare publish error (${response.status}): ${await response.text()}`,
    );
  }

  const result = await response.json();
  console.log(
    `Interactive briefing published. Applications will be paged in Discord. Message ID: ${result.messageId}`,
  );
}

async function main() {
  const today = getManilaToday();
  const pages = await getAllApplications();

  const applicationSummary = buildApplicationSummary(pages);
  const followUpSummary = buildFollowUpSummary(pages, today);
  const missingFollowUpSummary = buildMissingFollowUpSummary(pages);
  const staleApplicationsSummary = buildStaleApplicationsSummary(pages, today);
  const recommendations = buildFollowUpRecommendations(
    pages.map((page) => {
      const properties = page.properties;
      return {
        company: getText(properties["Company / Program"]) || "Unnamed application",
        role: getText(properties["Role"]),
        status: getText(properties["Status"]) || "Status missing",
        nextAction: getText(properties["Next Action"]),
        followUpDate: getDate(properties["Next Follow-up"], "Next Follow-up"),
        lastContact: getDate(properties["Last Contact"], "Last Contact"),
        applicationDate: getDate(properties["Application Date"], "Application Date"),
      };
    }),
    today,
  );
  const recommendationSummary = formatFollowUpRecommendations(recommendations);

  const embeds = [
    {
      title: "APPLICATION PIPELINE",
      description: applicationSummary,
    },
    {
      title: "FOLLOW-UP OVERVIEW",
      description: followUpSummary,
    },
    {
      title: "MISSING FOLLOW-UP DATES",
      description: missingFollowUpSummary,
    },
    {
      title: "STALE APPLICATIONS (7+ BUSINESS DAYS)",
      description: staleApplicationsSummary,
    },
    {
      title: "FOLLOW-UP RECOMMENDATIONS",
      description: recommendationSummary,
    },
  ];

  await sendToDiscord(embeds, today);

  console.log(`Briefing sent. Applications: ${pages.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
