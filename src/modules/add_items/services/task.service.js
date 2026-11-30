// Tasks: generate from the AI, list (paged + filtered), change status, delete.
// Every exported function returns { status, body } and never touches Express.
import { prisma } from "../helpers/prisma.client.js";
import { buildTaskPrompt } from "../helpers/category.prompts.js";
import { ITEM_CONTEXT_SELECT } from "../helpers/item.select.js";
import { toDueAt } from "../helpers/task.due.js";
import { findShopsForTasks, resolveShopLocation } from "./shop.suggestions.js";
import { refreshTaskStatuses, statusFromDueAt } from "../helpers/task.status.js";
import { notifyUser, NOTIFICATION_TYPES } from "../../notification/notification.service.js";
import { openAiPost } from "../../../common/helper/openai.helper.js";
import { isUserPremium } from "../../../common/helper/subscription.helper.js";
import { reply } from "../../../common/helper/service.result.js";

// export const generateTasks = async (req, res) => {
//   try {
//     const { id: taskId } = req.params;
//     const { answers } = req.body;

//     if (!req.user?.userId) {
//       return res.status(400).json({ message: "User ID is required" });
//     }

//     if (!answers || !Array.isArray(answers) || answers.length === 0) {
//       return res.status(400).json({ message: "Answers are required" });
//     }

//     // if taskes already exist for this item, return those tasks
//     const existingTasks = await prisma.tasks.findMany({
//       where: { item_id: taskId },
//     });
//     if (existingTasks.length > 0) {
//       return res.json({ success: true, tasks: existingTasks });
//     }

//     const item = await prisma.item.findUnique({ where: { id: taskId } });
//     if (!item) return res.status(404).json({ message: "Item not found" });

//     const questionRecord = await prisma.questions.findUnique({
//       where: { itemId: taskId },
//       select: { question: true },
//     });

//     if (!questionRecord?.question) {
//       return res
//         .status(404)
//         .json({ message: "Question not found for this Task ID" });
//     }

//     const questions = Array.isArray(questionRecord.question)
//       ? questionRecord.question
//       : [questionRecord.question];

//     if (answers.length !== questions.length) {
//       return res.status(400).json({
//         message: "Number of answers must match number of questions",
//       });
//     }

//     const user = await prisma.user.findUnique({
//       where: { id: item.user_id },
//       select: { is_subscribed: true, role: true },
//     });

//     if (!user || (!user.is_subscribed && user.role !== "premium")) {
//       return res.json({
//         success: false,
//         message: "Oops, need subscription to create tasks",
//       });
//     }

//     const hasNo = answers.some((ans) => ans.toUpperCase() === "NO");
//     if (!hasNo) {
//       return res.json({ success: true, message: "No tasks needed" });
//     }

//     const pairedQA = questions.map((q, i) => ({
//       question: q,
//       answer: answers[i],
//     }));

//     const prompt = `
// You are a maintenance diagnostic assistant.
// Below are diagnostic questions with the user's YES/NO answers:

// ${pairedQA.map((q, i) => `${i + 1}. ${q.question} → ${q.answer}`).join("\n")}

// For each "NO" answer, generate one maintenance task with:
// - task_name
// - description (brief, 1-2 sentences)
// - due_in_days
// - shop_suggestions: [{ name, rating, total_reviews, contact, google_map_url }]

// Return ONLY valid JSON array of tasks. Example:
// [
//   {
//     "task_name": "Replace Engine Oil",
//     "description": "Oil level was low. Replace engine oil soon.",
//     "due_in_days": 7,
//     "shop_suggestions": [
//       {
//         "name": "AutoCare Center",
//         "rating": 4.7,
//         "total_reviews": 230,
//         "contact": "xxx-xxx-xxxx",
//         "google_map_url": "https://maps.google.com/?q=AutoCare+Center"
//       }
//     ]
//   }
// ]

// If all answers are "YES", respond with an empty array [].
// `;

//     const aiResponse = await axios.post(
//       "https://api.openai.com/v1/chat/completions",
//       {
//         model: process.env.CHAT_GPT_MODEL_NAME || "gpt-4-turbo",
//         messages: [{ role: "user", content: prompt }],
//       },
//       {
//         headers: {
//           Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY}`,
//         },
//       },
//     );

//     let raw = aiResponse.data.choices[0].message.content.trim();

//     // Remove code fences or extra characters
//     raw = raw
//       .replace(/^```(?:json)?/i, "")
//       .replace(/```$/, "")
//       .trim();

//     let tasks;
//     try {
//       tasks = JSON.parse(raw);
//     } catch (err) {
//       console.error("❌ Failed to parse GPT JSON:", raw);
//       return res.status(500).json({ message: "Invalid JSON from AI" });
//     }

//     // If GPT returns no tasks
//     if (!Array.isArray(tasks) || tasks.length === 0) {
//       return res.json({ success: true, message: "No tasks needed" });
//     }

//     // ✅ Store tasks in DB
//     const createdTasks = await Promise.all(
//       tasks.map((t) =>
//         prisma.tasks.create({
//           data: {
//             item_name: item.name,
//             upcoming_task: t.task_name,
//             description: t.description,
//             last_date: new Date(Date.now() + (t.due_in_days || 7) * 86400000),
//             item: { connect: { id: item.id } },
//             user: { connect: { id: item.user_id } },
//             shop_suggestions: t.shop_suggestions || [],
//           },
//         }),
//       ),
//     );

//     console.log(`✅ Created ${createdTasks.length} tasks`);
//     return res.json({ success: true, tasks: createdTasks });
//   } catch (error) {
//     console.error("🔥 Error generating tasks:", error);
//     return res.status(500).json({ message: "Failed to generate tasks" });
//   }
// };

export const generateTasks = async ({ userId, params, body }) => {
  try {
    const { id } = params; // itemId

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const item = await prisma.item.findUnique({
      where: { id },
      select: ITEM_CONTEXT_SELECT,
    });

    if (!item) return reply(404, { message: "Item not found" });

    if (item.user_id !== userId) {
      return reply(403, { message: "You do not have access to this item" });
    }

    if (!(await isUserPremium(userId))) {
      return reply(403, {
        success: false,
        premiumRequired: true,
        message: "Upgrade to Premium to generate maintenance tasks.",
      });
    }

    // Only generate once per item
    const existingTasks = await prisma.tasks.findMany({
      where: { item_id: id },
    });

    if (existingTasks.length > 0) {
      return reply(200, { success: true, tasks: existingTasks });
    }

    const currentDate = new Date().toISOString().split("T")[0];

    const vehiclePrompt = `
You are Maintenance Genie, a vehicle maintenance schedule generator.
Your job is to create a standard maintenance schedule based on the provided vehicle
information.

Input variables:
- Year: ${item.year_of_the_model || "Not available"}
- Make: ${item.brand || "Not available"}
- Model: ${item.model || "Not available"}
- Engine: ${item.engine || "Not available"}
- Current Mileage: ${item.current_mileage || "Not available"}
- Current Date: ${currentDate}
- Average Miles Driven Per Year: ${item.average_mileage_per_year || 0}
- User Notes: ${item.user_notes || "None"}

Instructions:
Generate a practical maintenance schedule for this vehicle based on the current
mileage, vehicle age, and average annual mileage.

Include common maintenance tasks such as:
- Engine oil and filter
- Tire rotation
- Engine air filter
- Cabin air filter
- Brake inspection
- Battery inspection
- Coolant service
- Transmission fluid service
- Differential fluid service, if applicable
- Transfer case fluid service, if applicable
- Spark plugs
- Serpentine belt
- Brake fluid
- Power steering fluid, if applicable
- Wiper blades
- Tires
- General inspection

Rules:
- Return valid JSON only.
- Do not include markdown.
- Do not include text outside the JSON.
- Do not invent exact manufacturer service intervals unless they are widely known and
confidently applicable.
- If the exact interval is uncertain, use a conservative general interval and set
"manufacturer_interval_uncertain" to true.
- If the vehicle has special systems, such as hybrid drive, AWD, 4WD, diesel engine,
turbocharger, timing belt, CVT, or severe-duty use, include relevant maintenance items
when applicable.
- Use the current mileage and average miles driven per year to estimate the next due
mileage and next due date.
- If average miles driven per year is missing or zero, calculate mileage-based due items
only and set due date to "Unknown."
- Mark items as "Due Now", "Upcoming", "Future", or "Overdue".
- Prioritize safety-related items such as brakes, tires, steering, and suspension.
- Use plain language.
- Always recommend verifying exact intervals, fluid specifications, torque specs, and
part numbers with the owner's manual or service manual.

Return this exact JSON structure:
{
  "vehicle": {
    "year": "${item.year_of_the_model || ""}",
    "make": "${item.brand || ""}",
    "model": "${item.model || ""}",
    "engine": "${item.engine || ""}",
    "current_mileage": "${item.current_mileage || ""}",
    "current_date": "${currentDate}",
    "average_miles_per_year": "${item.average_mileage_per_year || ""}"
  },
  "schedule_summary": "",
  "maintenance_items": [
    {
      "task": "",
      "category": "",
      "recommended_interval": "",
      "last_service_assumption": "",
      "next_due_mileage": "",
      "next_due_date": "",
      "status": "",
      "priority": "",
      "manufacturer_interval_uncertain": true,
      "notes": ""
    }
  ],
  "immediate_attention_items": [],
  "upcoming_items": [],
  "future_items": [],
  "manual_check_required": true,
  "manual_check_reason": "Exact service intervals, fluid specifications, capacities, part
numbers, and torque specifications should be verified with the owner's manual or
service manual."
}
    `.trim();

    // Home / Other schedules are built from the details plus every answer given.
    let prompt = vehiclePrompt;
    if (item.category === "Vehicle") {
      // Vehicle answers (Yes / No / Planned) adjust the schedule.
      const vehicleAnswers = await prisma.questions.findMany({
        where: { itemId: id, userAnswer: { not: null } },
        orderBy: { created_at: "asc" },
      });

      if (vehicleAnswers.length > 0) {
        prompt = `${vehiclePrompt}

──────────────────────────────
OWNER'S MAINTENANCE HISTORY ANSWERS
──────────────────────────────
${vehicleAnswers
  .map(
    (q) =>
      `- ${q.maintenanceItem || q.itemKey}: ${q.question} -> ${q.userAnswer}`,
  )
  .join("\n")}

How to use these answers:
- "Yes": the service was already done. Do NOT create a task for it. If it matches a
  standard task, set last_service_assumption to "Reported done by owner" and push the
  next due date out accordingly.
- "No": the service has not been done. Create a task for it and raise its priority
  (and mark it "Due Now" or "Overdue" when the mileage or age warrants it).
- "Planned": create the task with status "Upcoming".
- Items not covered by these answers follow the normal schedule rules above.`;
      }
    } else {
      const answered = await prisma.questions.findMany({
        where: { itemId: id },
        orderBy: { created_at: "asc" },
      });
      prompt = buildTaskPrompt(
        item,
        answered.filter((q) => q.answer !== null || q.skipped),
      );
    }

    const response = await openAiPost(
      "https://api.openai.com/v1/chat/completions",
      {
        model: process.env.CHAT_GPT_MODEL_NAME || "gpt-4",
        messages: [{ role: "user", content: prompt }],
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}`,
        },
      },
    );

    let raw = response.data.choices[0].message.content.trim();

    if (raw.startsWith("```")) {
      raw = raw
        .replace(/^```(?:json)?/, "")
        .replace(/```$/, "")
        .trim();
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.error("Failed to parse tasks JSON from GPT:", raw);
      return reply(500, { message: "Invalid JSON response from AI" });
    }

    // tasks are unique per (item, name); drop repeats the AI may return
    const seenTasks = new Set();
    const maintenanceItems = (parsed.maintenance_items || []).filter((m) => {
      const key = String(m?.task || "").trim().toLowerCase();
      if (!key || seenTasks.has(key)) return false;
      seenTasks.add(key);
      return true;
    });

    // Map GPT's status strings to the Task_Status enum
    const statusMap = {
      "due now": "DueNow",
      "upcoming": "Upcoming",
      "future": "Future",
      "overdue": "Overdue",
    };

    const mapStatus = (val) => {
      const mapped = statusMap[String(val || "").toLowerCase()];
      return mapped || "DueNow"; // fallback if GPT returns something unexpected
    };

    // Map GPT's priority strings to the Task_Priority enum
    const priorityMap = { high: "High", medium: "Medium", low: "Low" };
    const mapPriority = (val) => {
      const mapped = priorityMap[String(val || "").toLowerCase()];
      return mapped || null;
    };

    // Parse next_due_date — GPT may return "Unknown" or a real date string
    const parseDueDate = (val) => {
      if (!val || val === "Unknown") return null;
      const parsed = new Date(val);
      return isNaN(parsed.getTime()) ? null : parsed;
    };

    const created = await prisma.$transaction(
      maintenanceItems.map((m) =>
        prisma.tasks.create({
          data: {
            item_id: id,
            user_id: userId,
            item_name: item.name,
            upcoming_task: m.task,
            description: m.notes || null,
            category: m.category || null,
            recommended_interval: m.recommended_interval || null,
            last_service_assumption: m.last_service_assumption || null,
            next_due_mileage: m.next_due_mileage || null,
            next_due_date: m.next_due_date || null,
            // real timestamp for the reminder cron; a lone Other task (a one-time
            // task) falls back to the due date the user entered
            due_at:
              toDueAt(m.next_due_date) ??
              (item.category === "Custom" && maintenanceItems.length === 1
                ? item.due_date
                : null),
            priority: mapPriority(m.priority),
            manufacturer_interval_uncertain:
              m.manufacturer_interval_uncertain !== false,
            status: mapStatus(m.status),
          },
        }),
      ),
    );

    // AI-suggested shops for each kind of task, near the user when a location is
    // known (otherwise well-known chains); a failure never fails the request.
    let tasksOut = created;
    if (created.length > 0) {
      const owner = await prisma.user.findUnique({
        where: { id: userId },
        select: { city: true, state: true, postal_code: true, country: true },
      });
      const location = resolveShopLocation({ body: body, item, user: owner });
      const shopsByCategory = await findShopsForTasks(created, item.category, location);

      if (shopsByCategory.size > 0) {
        await prisma.$transaction(
          [...shopsByCategory].map(([category, shops]) =>
            prisma.tasks.updateMany({
              where: { item_id: id, category },
              data: { shop_suggestions: shops },
            }),
          ),
        );
        tasksOut = created.map((t) => ({
          ...t,
          shop_suggestions: shopsByCategory.get(t.category) ?? t.shop_suggestions,
        }));
      }
    }

    if (created.length > 0) {
      notifyUser(userId, {
        title: "Your tasks are ready",
        body: `${created.length} maintenance task${created.length === 1 ? "" : "s"} created for ${item.name}.`,
        type: NOTIFICATION_TYPES.TASKS_CREATED,
        entityId: id,
        data: { itemId: id, count: created.length },
      });
    }

    return reply(200, { success: true, tasks: tasksOut });
  } catch (error) {
    console.error("Error generating tasks:", error.response?.data || error.message);
    return reply(500, { message: "Failed to generate tasks" });
  }
};

// Removed: this old toggle used the statuses "Due" / "Completed" (not in the enum) and
// crashed on an unknown task id. Use PATCH /api/items/toggle-task-status/:id (changeTaskStatus).
// //need to work in here
// export const updateStatusOfTask = async (req, res) => {
//   try {
//     const { id } = req.params;
//     console.log("id", id);
//     const userId = req.user?.userId;
//     console.log("userId", userId);
//     if (!userId) {
//       return res.status(400).json({ message: "User ID is required" });
//     }
//
//     const task = await prisma.tasks.findUnique({
//       where: { id: id },
//       select: { id: true, status: true, user_id: true },
//     });
//
//     console.log(task.user_id);
//
//     // user is owner of the task
//     if (userId !== task.user_id) {
//       return res
//         .status(403)
//         .json({ message: "You are not authorized to update this task" });
//     }
//
//     if (!id) {
//       return res.status(400).json({ message: "Task ID is required" });
//     }
//
//     if (!task) {
//       return res.status(404).json({ message: "Task not found" });
//     }
//
//     const newStatus = task.status === "Due" ? "Completed" : "Due";
//
//     const updatedTask = await prisma.tasks.update({
//       where: { id: id },
//       data: { status: newStatus },
//     });
//
//     return res.status(200).json({
//       message: "Task status updated successfully",
//       task: updatedTask,
//     });
//   } catch (error) {
//     console.error("Error updating task status:", error.response?.data || error.message);
//     return res
//       .status(500)
//       .json({ message: "Internal server error", error: error.message });
//   }
// };
// Not needed any more: use GET /api/items/all-tasks?filter=completed (paged).
// // get all completed task for an user
// export const getAllcomletedTasksForUser = async (req, res) => {
//   try {
//     const userId = req.user?.userId;
//     if (!userId) {
//       return res.status(400).json({ message: "User ID is required" });
//     }
//     const tasks = await prisma.tasks.findMany({
//       where: { user_id: userId, status: "Complete" },
//       orderBy: { created_at: "desc" },
//     });
//
//     return res.status(200).json({
//       success: true,
//       message: "Completed Tasks retrieved successfully",
//       tasks,
//     });
//   } catch (error) {
//     console.error("Error retrieving completed tasks:", error.response?.data || error.message);
//     return res
//       .status(500)
//       .json({ message: "Internal server error", error: error.message });
//   }
// };

// GET /api/items/:id/tasks?filter=all&page=1&limit=20
// Same paging, filters and response as /all-tasks, for one item. 404 if the item
// does not exist, 403 if it belongs to someone else.
export const getAllTasksForAnItem = async ({ userId, params, query }) => {
  try {
    const { id } = params;
    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }
    if (!id) {
      return reply(400, { message: "Item ID is required" });
    }

    const item = await prisma.item.findUnique({
      where: { id },
      select: { user_id: true },
    });
    if (!item) return reply(404, { message: "Item not found" });
    if (item.user_id !== userId) {
      return reply(403, { message: "You do not have access to this item" });
    }

    return await sendTaskPage(query, { user_id: userId, item_id: id });
  } catch (error) {
    console.error("Error retrieving tasks:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};

// PATCH /api/items/toggle-task-status/:id
// - No body: a real toggle. An open task becomes Complete; a Complete task is
//   reopened with the status its due date calls for (Overdue, DueNow, ...).
// - { "status": "Complete" }: marks it complete (does nothing if it already is).
// - { "status": "Overdue" | "DueNow" | "Upcoming" | "Future" }: reopens it. The
//   status is worked out from the due date, so the value sent is only a way of
//   saying "not complete". A task with no due date gets the value that was sent.
export const changeTaskStatus = async ({ userId, params, body }) => {
  try {
    const { id } = params; // taskId
    const requested = body?.status;

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const validStatuses = ["DueNow", "Upcoming", "Future", "Overdue", "Complete"];

    if (requested !== undefined && !validStatuses.includes(requested)) {
      return reply(400, {
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}`,
      });
    }

    const task = await prisma.tasks.findUnique({
      where: { id },
      select: { user_id: true, status: true, due_at: true },
    });

    if (!task) {
      return reply(404, { message: "Task not found" });
    }

    if (task.user_id !== userId) {
      return reply(403, { message: "You do not have access to this task" });
    }

    const complete = requested ? requested === "Complete" : task.status !== "Complete";

    const data = complete
      ? { status: "Complete", last_date: new Date() }
      : {
          // reopened: the status the due date calls for, and no "done on" date
          status: task.due_at ? statusFromDueAt(task.due_at) : (requested ?? "DueNow"),
          last_date: null,
        };

    // already in the state asked for: nothing to write (keeps the original last_date)
    const unchanged = complete && task.status === "Complete";
    const updatedTask = unchanged
      ? await prisma.tasks.findUnique({ where: { id } })
      : await prisma.tasks.update({ where: { id }, data });

    return reply(200, {
      success: true,
      message: "Task status updated successfully",
      task: updatedTask,
    });
  } catch (error) {
    console.error("Error updating task status:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};


// ?filter= value -> the task `status` it matches ("all" matches every task)
const TASK_FILTERS = {
  all: null,
  overdue: "Overdue",
  duenow: "DueNow",
  upcoming: "Upcoming",
  future: "Future",
  completed: "Complete",
};
const TASK_PAGE_DEFAULT = 20;
const TASK_PAGE_MAX = 100;

// Sends one page of tasks. `scope` says which tasks are listed ({ user_id } for all
// of a user's tasks, { user_id, item_id } for one item). The filter is part of the
// database query, so every page holds only matching tasks and `total` counts only
// matching tasks; `counts` (for tab badges) ignores the filter and the page.
const sendTaskPage = async (query, scope) => {
  const filter = String(query.filter ?? "all").trim().toLowerCase() || "all";
  if (!Object.hasOwn(TASK_FILTERS, filter)) {
    return reply(400, {
      message: `Invalid filter. Must be one of: ${Object.keys(TASK_FILTERS).join(", ")}`,
    });
  }

  const toInt = (v, fallback) => {
    const n = Number.parseInt(v, 10);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };
  const page = toInt(query.page, 1);
  const limit = Math.min(toInt(query.limit, TASK_PAGE_DEFAULT), TASK_PAGE_MAX);

  // Bring this user's task statuses up to date with the clock first, so the
  // filters, `total` and `counts` below are right. A failure only means the
  // statuses are as stale as they were; the list is still returned.
  try {
    await refreshTaskStatuses({ userId: scope.user_id });
  } catch (err) {
    console.error("refreshTaskStatuses failed:", err.message);
  }

  const status = TASK_FILTERS[filter];
  const where = { ...scope, ...(status ? { status } : {}) };

  const [tasks, total, grouped] = await Promise.all([
    prisma.tasks.findMany({
      where,
      // id breaks ties, so tasks created in the same instant never move between pages
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.tasks.count({ where }),
    prisma.tasks.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
  ]);

  const byStatus = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
  const counts = { all: grouped.reduce((sum, g) => sum + g._count._all, 0) };
  for (const [name, st] of Object.entries(TASK_FILTERS)) {
    if (st) counts[name] = byStatus[st] ?? 0;
  }

  const totalPages = Math.ceil(total / limit);
  return reply(200, {
    success: true,
    message: "Tasks retrieved successfully",
    tasks,
    filter,
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
    counts,
  });
};

// GET /api/items/all-tasks?filter=all&page=1&limit=20
export const getAlltasksForAuser = async ({ userId, query }) => {
  try {
    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }
    return await sendTaskPage(query, { user_id: userId });
  } catch (error) {
    console.error("Error retrieving tasks:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};


//delete a task for an user
export const deleteTask = async ({ userId, params }) => {
  try {
    const { id } = params;
    if (!id) {
      return reply(400, { message: "Task ID is required" });
    }
    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }
    const task = await prisma.tasks.findUnique({ where: { id } });
    if (!task) {
      return reply(404, { message: "Task not found" });
    }
    if (task.user_id !== userId) {
      return reply(403, { message: "You are not authorized to delete this task" });
    }
    await prisma.tasks.delete({ where: { id } });
    return reply(200, { success: true, message: "Task deleted successfully" });
  } catch (error) {
    console.error("Error deleting task:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};
