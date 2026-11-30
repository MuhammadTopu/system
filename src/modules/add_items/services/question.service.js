import { prisma } from "../helpers/prisma.client.js";
import {
  MAX_QUESTION_ROUNDS,
  buildQuestionPrompt,
  normalizeQuestions,
  validateAnswer,
} from "../helpers/category.prompts.js";
import { ITEM_CONTEXT_SELECT } from "../helpers/item.select.js";
import { openAiPost, parseJsonResponse } from "../../../common/helper/openai.helper.js";
import { isUserPremium } from "../../../common/helper/subscription.helper.js";
import { reply } from "../../../common/helper/service.result.js";

// export const generateQuestions = async (req, res) => {
//   try {
//     const { id } = req.params;

//     const item = await prisma.item.findUnique({
//       where: { id },
//       select: {
//         category: true,
//         brand: true,
//         model: true,
//         year_of_the_model: true,
//         purchase_date: true,
//       },
//     });

//     if (!item) return res.status(404).json({ message: "Item not found" });

//     const questionss = await prisma.questions.findUnique({
//       where: { itemId: id },
//       select: { question: true },
//     });

//     if (questionss && questionss.question && questionss.question !== "") {
//       return res.json({ success: true, questions: questionss.question });
//     } else {
//       const prompt = `
//         Based on the following item details, generate 5 yes/no diagnostic questions about possible issues:
//         - Category: ${item.category}
//         - Brand: ${item.brand}
//         - Model: ${item.model}
//         - Purchase Date: ${item.purchase_date}
//         - Year of making this model: ${item.year_of_the_model || "Not available"}
//         Please respond in JSON array format: ["Question 1?", "Question 2?", ...]
//         Make valid questions related to the ${item.category} ${item.brand} ${item.model} (${item.year_of_the_model}).
//         For example, a car made in 2015 will have different issues than a car made in 2020.
//         If the car was made in 2015, it may have common issues that everyone with that car model faces.
//         According to that, generate relevant questions.
//       `;

//       const response = await axios.post(
//         "https://api.openai.com/v1/chat/completions",
//         {
//           model: process.env.CHAT_GPT_MODEL_NAME || "gpt-4",
//           messages: [{ role: "user", content: prompt }],
//         },
//         {
//           headers: {
//             Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}`,
//           },
//         },
//       );

//       let raw = response.data.choices[0].message.content.trim();

//       if (raw.startsWith("```")) {
//         raw = raw
//           .replace(/^```(?:json)?/, "")
//           .replace(/```$/, "")
//           .trim();
//       }

//       let questions;
//       try {
//         questions = JSON.parse(raw);
//       } catch (err) {
//         console.error("Failed to parse questions JSON from GPT:", raw);
//         return res
//           .status(500)
//           .json({ message: "Invalid JSON response from AI" });
//       }

//       let savedQuestions;
//       if (questionss) {
//         savedQuestions = await prisma.questions.update({
//           where: { itemId: id },
//           data: { question: questions },
//         });
//       } else {
//         savedQuestions = await prisma.questions.create({
//           data: {
//             question: questions,
//             itemId: id,
//           },
//         });
//       }

//       return res.json({ success: true, questions: savedQuestions.question });
//     }
//   } catch (error) {
//     console.error("Error generating questions:", error);
//     return res.status(500).json({ message: "Failed to generate questions" });
//   }
// };


// Shape of a Home / Other question sent to the app.
const formatAdaptiveQuestion = (q) => ({
  id: q.id,
  question_id: q.itemKey,
  question_text: q.question,
  input_type: q.input_type,
  options: q.options || [],
  optional: q.optional,
  reason: q.reason,
  maintenance_impact: q.maintenance_impact,
  round: q.round,
  answer: q.answer,
  skipped: q.skipped,
});

// One AI round of follow-up questions for a Home / Other item. Throws if the AI
// call or its JSON fails; nothing is saved here.
const askAdaptiveQuestions = async (item, answered, round, existingKeys) => {
  const response = await openAiPost(
    "https://api.openai.com/v1/chat/completions",
    {
      model: process.env.CHAT_GPT_MODEL_NAME || "gpt-4o",
      messages: [
        { role: "user", content: buildQuestionPrompt(item, answered, round) },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    },
  );

  const parsed = parseJsonResponse(response.data.choices[0].message.content);
  const limit = round === 1 ? (item.category === "Home" ? 8 : 6) : 4;
  const questions = normalizeQuestions(parsed.questions, existingKeys, limit);

  return {
    needs_more_information: parsed.needs_more_information !== false && questions.length > 0,
    questions,
  };
};

const saveAdaptiveQuestions = async (itemId, category, questions, round) => {
  await prisma.questions.createMany({
    data: questions.map((q) => ({
      itemId,
      itemKey: q.itemKey,
      category,
      question: q.question,
      reason: q.reason,
      input_type: q.input_type,
      options: q.options,
      optional: q.optional,
      maintenance_impact: q.maintenance_impact,
      round,
    })),
    skipDuplicates: true,
  });

  return prisma.questions.findMany({
    where: { itemId, round },
    orderBy: { created_at: "asc" },
  });
};

const isAnswered = (q) => q.answer !== null || q.skipped;

// Home / Other: round 1 of questions, or whatever already exists.
const generateAdaptiveQuestionsForItem = async (item, id) => {
  const existing = await prisma.questions.findMany({
    where: { itemId: id },
    orderBy: { created_at: "asc" },
  });

  if (existing.length > 0) {
    return reply(200, {
      success: true,
      round: Math.max(...existing.map((q) => q.round)),
      needs_more_information: existing.some((q) => !isAnswered(q)),
      questions: existing.map(formatAdaptiveQuestion),
    });
  }

  const { needs_more_information, questions } = await askAdaptiveQuestions(
    item,
    [],
    1,
    [],
  );

  const saved = questions.length
    ? await saveAdaptiveQuestions(id, item.category, questions, 1)
    : [];

  return reply(200, {
    success: true,
    round: 1,
    needs_more_information,
    questions: saved.map(formatAdaptiveQuestion),
  });
};

// Home / Other: validate and store answers, then ask for the next round if needed.
const submitAdaptiveAnswers = async (item, id, answers) => {
  const questions = await prisma.questions.findMany({
    where: { itemId: id },
    orderBy: { created_at: "asc" },
  });

  if (questions.length === 0) {
    return reply(404, { message: "No questions found for this item" });
  }

  const pending = questions.filter((q) => !isAnswered(q));
  if (pending.length === 0) {
    return reply(200, {
      success: true,
      message: "All questions have already been answered.",
      round: Math.max(...questions.map((q) => q.round)),
      needs_more_information: false,
      questions: [],
    });
  }

  const byRef = new Map();
  pending.forEach((q) => {
    byRef.set(q.itemKey, q);
    byRef.set(q.id, q);
  });

  const updates = new Map(); // db id -> data
  for (const a of answers) {
    const q = byRef.get(a?.question_id);
    if (!q) {
      return reply(400, {
        message: `Unknown or already answered question: ${a?.question_id}`,
      });
    }
    if (updates.has(q.id)) {
      return reply(400, { message: `Duplicate answer for ${q.itemKey}` });
    }

    if (a.skipped === true) {
      if (!q.optional) {
        return reply(400, { message: `${q.itemKey} is required and cannot be skipped` });
      }
      updates.set(q.id, { skipped: true });
      continue;
    }

    const result = validateAnswer(q, a.answer);
    if (result.error) return reply(400, { message: result.error });
    updates.set(q.id, { answer: result.value });
  }

  const missing = pending.filter((q) => !q.optional && !updates.has(q.id));
  if (missing.length > 0) {
    return reply(400, {
      message: `Please answer the required questions: ${missing.map((q) => q.itemKey).join(", ")}`,
    });
  }

  // optional questions left out of the submission count as skipped
  pending.forEach((q) => {
    if (!updates.has(q.id)) updates.set(q.id, { skipped: true });
  });

  await prisma.$transaction(
    [...updates].map(([qid, data]) =>
      prisma.questions.update({ where: { id: qid }, data }),
    ),
  );

  const round = Math.max(...questions.map((q) => q.round));
  let nextQuestions = [];

  if (round < MAX_QUESTION_ROUNDS) {
    try {
      const all = await prisma.questions.findMany({
        where: { itemId: id },
        orderBy: { created_at: "asc" },
      });
      const result = await askAdaptiveQuestions(
        item,
        all.filter(isAnswered),
        round + 1,
        all.map((q) => q.itemKey),
      );
      if (result.needs_more_information) {
        nextQuestions = await saveAdaptiveQuestions(
          id,
          item.category,
          result.questions,
          round + 1,
        );
      }
    } catch (err) {
      // answers are already saved; the user can still move on to task generation
      console.error(
        "Error generating follow-up questions:",
        err.response?.data || err.message,
      );
    }
  }

  return reply(200, {
    success: true,
    round: nextQuestions.length ? round + 1 : round,
    needs_more_information: nextQuestions.length > 0,
    questions: nextQuestions.map(formatAdaptiveQuestion),
  });
};

export const generateQuestions = async ({ userId, params }) => {
  try {
    const { id } = params;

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
        message: "Upgrade to Premium to generate maintenance questions.",
      });
    }

    if (item.category !== "Vehicle") {
      return await generateAdaptiveQuestionsForItem(item, id);
    }

    const existingQuestions = await prisma.questions.findMany({
      where: { itemId: id },
    });

    if (existingQuestions.length > 0) {
      return reply(200, { success: true, questions: existingQuestions });
    }

    const currentDate = new Date().toISOString().split("T")[0];

    const prompt = `
You are Maintenance Genie, an expert automotive maintenance assistant specializing in
vehicle-specific maintenance history.

Your task is to analyze the provided vehicle information and generate a list of 5–10
maintenance history questions that are unique to this exact vehicle.

──────────────────────────────
INPUT VARIABLES
──────────────────────────────
Year: ${item.year_of_the_model || "Not available"}
Make: ${item.brand || "Not available"}
Model: ${item.model}
Engine: ${item.engine || "Not available"}
Transmission: ${item.transmission || "Not available"}
Drivetrain: ${item.drivetrain || "Not available"}
Current Mileage: ${item.current_mileage || "Not available"}
Current Date: ${currentDate}

──────────────────────────────
OBJECTIVE
──────────────────────────────
Determine which major maintenance items are unique to this specific vehicle based on
its year, make, model, engine, transmission, drivetrain, current mileage, vehicle age,
known manufacturer maintenance recommendations, well-documented reliability concerns,
and common high-mileage wear items.

The goal is NOT to build a maintenance schedule.
The goal IS to determine whether important vehicle-specific maintenance has already
been completed by asking the user a series of questions.

──────────────────────────────
DO NOT INCLUDE
──────────────────────────────
Do NOT generate questions regarding routine maintenance, including:
Engine oil changes, tire rotations, engine air filters, cabin air filters, brake pad
inspections, battery inspections, wiper blades, regular coolant changes, regular brake
fluid changes, or any standard maintenance already covered by the general maintenance
schedule.

──────────────────────────────
INCLUDE QUESTIONS FOR
──────────────────────────────
Questions must be generated ONLY from the following fixed list of maintenance items.
This list is closed — do not introduce, substitute, or invent any maintenance item
that is not explicitly on this list, even if you believe it is relevant to the vehicle.

- Water pumps
- Timing belts
- Timing chain inspections
- Radiator replacement
- Thermostat replacement
- Transfer case service
- Front differential service
- Rear differential service
- CVT fluid service
- Automatic transmission service
- Valve adjustments
- Turbocharger maintenance
- Supercharger maintenance
- Diesel fuel filters
- Hybrid battery cooling system service
- Suspension components
- Wheel bearings
- Ball joints
- Tie rod ends
- Control arm bushings
- Intake valve carbon cleaning
- PCV valve replacement
- Vehicle-specific wear items
- Manufacturer-specific major services
- Known high-failure components

Only include items from this list that are appropriate for THIS vehicle (based on
engine, drivetrain, transmission, and trim).

──────────────────────────────
RULES
──────────────────────────────
1. Generate between 5 and 10 questions.
2. Every question must be specific to the exact vehicle provided.
3. Never invent obscure or unsupported failures.
4. Only include maintenance items that are manufacturer recommended, widely accepted,
   well-documented reliability concerns, or common high-mileage wear items.
5. Do not duplicate routine maintenance.
6. Keep each question under 20 words.
7. Use language that an average vehicle owner will understand.
8. Every question must contain exactly these answer choices: Yes, No, Planned.
9. Include a short explanation describing why the question matters.
10. Include recommendations for every possible answer.
11. Every question MUST include a stable machine-readable ID.
12. IDs must always be lowercase, use snake_case, never include the vehicle year,
    make, model, or mileage, and never change for the same maintenance item.
13. IDs should describe the maintenance item itself (e.g. water_pump, timing_belt).
14. Include a human-readable maintenance item name (e.g. "Water Pump").
15. Include a priority level of High, Medium, or Low for every question.
16. Return ONLY valid JSON.
17. Do not include markdown.
18. Do not include explanations outside the JSON.
19. Prioritize quality over quantity. If fewer than 10 meaningful, vehicle-specific
    questions exist from the fixed list, return only the meaningful ones. Never
    generate filler questions, and never pull a question from outside the fixed list
    simply to reach 10.
20. Recommendations should be practical, conservative, and based on manufacturer
    guidance or widely accepted automotive maintenance practices. Never recommend
    unnecessary repairs.
21. If a maintenance item only applies to certain engines, drivetrains, trims, or
    transmissions, only include it when it applies to the provided vehicle.
22. Do not ask duplicate questions that cover the same maintenance item.
23. Recommendations should assume the user does not know the vehicle's service
    history unless otherwise indicated.
24. Do not generate a question for any maintenance item that is not explicitly named
    in the "INCLUDE QUESTIONS FOR" list. If no items from the list apply to this
    vehicle, return an empty "questions" array rather than substituting an unlisted item.

──────────────────────────────
RETURN THIS EXACT JSON FORMAT
──────────────────────────────
{
  "vehicle": {
    "year": "", "make": "", "model": "", "engine": "",
    "transmission": "", "drivetrain": "", "current_mileage": ""
  },
  "questions": [
    {
      "id": "water_pump",
      "maintenance_item": "Water Pump",
      "category": "Cooling System",
      "priority": "High",
      "question": "Has the water pump ever been replaced?",
      "reason": "The original water pump commonly wears with age and mileage.",
      "options": ["Yes", "No", "Planned"],
      "recommendations": {
        "yes": { "status": "Complete", "message": "No immediate action is recommended unless symptoms are present." },
        "no": { "status": "Recommended", "message": "Inspect the water pump and replace it if it is original or showing signs of wear." },
        "planned": { "status": "Planned", "message": "Continue monitoring for leaks or bearing noise until replacement is completed." }
      }
    }
  ]
}
    `.trim();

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
      console.error("Failed to parse questions JSON from GPT:", raw);
      return reply(500, { message: "Invalid JSON response from AI" });
    }

    const questionList = parsed.questions || [];

    const created = await prisma.$transaction(
      questionList.map((q) =>
        prisma.questions.create({
          data: {
            itemId: id,
            itemKey: q.id,
            maintenanceItem: q.maintenance_item,
            category: q.category,
            priority: q.priority,
            question: q.question,
            reason: q.reason,
            // userAnswer is optional and filled in later by submitAnswers
          },
        }),
      ),
    );

    return reply(200, { success: true, questions: created });
  } catch (error) {
    console.error("Error generating questions:", error.response?.data || error.message);
    return reply(500, { message: "Failed to generate questions" });
  }
};

export const submitAnswers = async ({ userId, params, body }) => {
  try {
    const { id } = params; // itemId
    const { answers } = body;

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    if (!Array.isArray(answers) || answers.length === 0) {
      return reply(400, { message: "answers must be a non-empty array" });
    }

    // Confirm the item exists and belongs to this user
    const item = await prisma.item.findUnique({
      where: { id },
      select: ITEM_CONTEXT_SELECT,
    });

    if (!item) {
      return reply(404, { message: "Item not found" });
    }

    if (item.user_id !== userId) {
      return reply(403, { message: "You do not have access to this item" });
    }

    if (!(await isUserPremium(userId))) {
      return reply(403, {
        success: false,
        premiumRequired: true,
        message: "Upgrade to Premium to submit answers and receive recommendations.",
      });
    }

    if (item.category !== "Vehicle") {
      return await submitAdaptiveAnswers(item, id, answers);
    }

    // Fetch this item's questions in a stable, predictable order
    const questions = await prisma.questions.findMany({
      where: { itemId: id },
      orderBy: { created_at: "asc" },
      include: { recommendations: true },
    });

    if (questions.length === 0) {
      return reply(404, { message: "No questions found for this item" });
    }

    // If any question already has an answer/recommendation, this item has
    // already been processed once — don't regenerate, just return what exists
    const alreadyAnswered = questions.some(
      (q) => q.userAnswer !== null || q.recommendations.length > 0,
    );

    if (alreadyAnswered) {
      return reply(200, {
        success: true,
        message: "Answers already submitted for this item.",
        questions,
      });
    }

    if (answers.length !== questions.length) {
      return reply(400, {
        message: `Expected ${questions.length} answers, received ${answers.length}`,
      });
    }

    // Normalize casing to match the OptionType enum exactly (Yes / No / Planned)
    const normalizeAnswer = (val) => {
      const map = { yes: "Yes", no: "No", planned: "Planned" };
      const normalized = map[String(val).toLowerCase()];
      return normalized || null;
    };

    const normalizedAnswers = answers.map(normalizeAnswer);

    if (normalizedAnswers.includes(null)) {
      return reply(400, {
        message: "Invalid answer value — must be Yes, No, or Planned (any casing)",
      });
    }

    // Pair each question with its corresponding answer by index
    const pairs = questions.map((q, i) => ({
      question: q,
      answer: normalizedAnswers[i],
    }));

    const prompt = `
You are Maintenance Genie, an expert automotive maintenance assistant.

For each maintenance question below, the vehicle owner has provided an answer
(Yes, No, or Planned). Generate a practical, conservative recommendation for
each one based on their answer.

──────────────────────────────
RULES
──────────────────────────────
1. Return exactly one recommendation per question, in the same order provided.
2. Each recommendation must include a "status" (e.g. "Complete", "Recommended",
   "Planned", "Attention Needed") and a "message" giving practical next-step
   guidance in plain language.
3. Recommendations should be based on manufacturer guidance or widely accepted
   automotive maintenance practices. Never recommend unnecessary repairs.
4. If the answer is "Yes", assume the maintenance was already done and confirm
   no further action is needed unless symptoms are present.
5. If the answer is "No", recommend inspecting/servicing the item, with urgency
   reflecting the question's priority.
6. If the answer is "Planned", acknowledge the plan and advise what to monitor
   in the meantime.
7. Return ONLY valid JSON. No markdown. No text outside the JSON.

──────────────────────────────
QUESTIONS AND ANSWERS
──────────────────────────────
${pairs
  .map(
    (p, i) => `
${i + 1}. ID: ${p.question.itemKey}
Maintenance Item: ${p.question.maintenanceItem}
Question: ${p.question.question}
Reason: ${p.question.reason}
User Answer: ${p.answer}
`,
  )
  .join("\n")}

──────────────────────────────
RETURN THIS EXACT JSON FORMAT
──────────────────────────────
{
  "recommendations": [
    {
      "id": "water_pump",
      "status": "Recommended",
      "message": "Inspect the water pump and replace it if it is original or showing signs of wear."
    }
  ]
}
    `.trim();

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
      console.error("Failed to parse recommendations JSON from GPT:", raw);
      return reply(500, { message: "Invalid JSON response from AI" });
    }

    const recList = parsed.recommendations || [];

    const recByKey = {};
    recList.forEach((r) => {
      recByKey[r.id] = r;
    });

    const operations = pairs.flatMap(({ question, answer }) => {
      const rec = recByKey[question.itemKey];

      const updateAnswer = prisma.questions.update({
        where: { id: question.id },
        data: { userAnswer: answer },
      });

      if (!rec) {
        return [updateAnswer];
      }

      const upsertRecommendation = prisma.recommendation.upsert({
        where: {
          questionId_option: { questionId: question.id, option: answer },
        },
        update: {
          status: rec.status,
          message: rec.message,
        },
        create: {
          questionId: question.id,
          option: answer,
          status: rec.status,
          message: rec.message,
        },
      });

      return [updateAnswer, upsertRecommendation];
    });

    await prisma.$transaction(operations);

    const updatedQuestions = await prisma.questions.findMany({
      where: { itemId: id },
      include: { recommendations: true },
    });

    return reply(200, { success: true, questions: updatedQuestions });
  } catch (error) {
    console.error("Error submitting answers:", error.response?.data || error.message);
    return reply(500, { message: "Failed to submit answers" });
  }
};
