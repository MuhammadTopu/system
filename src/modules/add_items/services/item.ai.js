import { openAiPost, parseJsonResponse } from "../../../common/helper/openai.helper.js";
import { buildServiceIntervalPrompt, buildForumPrompt } from "../helpers/category.prompts.js";

// const generateItemData = async (item) => {
//   try {
//     const serviceIntervalPrompt = `
//       Based on the following item details, generate recommended service intervals:
//       - Category: ${item.category || "Unspecified"}
//       - Brand: ${item.brand}
//       - Model: ${item.model}
//       - Total Mileage: ${item.total_mileage}
//       - Purchase Date: ${item.purchase_date}
//       Please provide a list of recommended service intervals (e.g., every X miles or every Y months).

//       if its not a vehicle, provide general maintenance intervals.
//       Make the intervals specific to the brand and model where possible.
//       Respond in a concise bullet-point format.
//     `;

//     const forumSuggestionPrompt = `
//       Based on the following item details, suggest related forums:
//       - Category: ${item.category || "Unspecified"}
//       - Brand: ${item.brand}
//       - Model: ${item.model}
//       Please suggest 3-5 forum suggestions for discussions related to this item.
//       check the country specific forums as well.
//       Respond in a concise bullet-point format.
//       If no relevant forums are found, respond with "No forums found".
//     `;

//     const serviceIntervalResponse = await axios.post(
//       "https://api.openai.com/v1/chat/completions",
//       {
//         model: process.env.CHAT_GPT_MODEL_NAME || "gpt-3.5-turbo",
//         messages: [
//           { role: "system", content: "You are a helpful assistant." },
//           { role: "user", content: serviceIntervalPrompt },
//         ],
//         max_tokens: 250,
//         temperature: 0.7,
//       },
//       {
//         headers: { Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY}` },
//       },
//     );

//     const forumSuggestionResponse = await axios.post(
//       "https://api.openai.com/v1/chat/completions",
//       {
//         model: process.env.CHAT_GPT_MODEL_NAME || "gpt-3.5-turbo",
//         messages: [
//           { role: "system", content: "You are a helpful assistant." },
//           { role: "user", content: forumSuggestionPrompt },
//         ],
//         max_tokens: 250,
//       },
//       {
//         headers: { Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY}` },
//       },
//     );

//     let forumSuggestions = [];
//     if (
//       forumSuggestionResponse.data &&
//       forumSuggestionResponse.data.choices &&
//       forumSuggestionResponse.data.choices[0].message
//     ) {
//       forumSuggestions =
//         forumSuggestionResponse.data.choices[0].message.content.split("\n");
//     }

//     return {
//       service_intervals:
//         serviceIntervalResponse.data.choices[0].message.content.split("\n"),
//       forum_suggestions: forumSuggestions,
//     };
//   } catch (error) {
//     console.error("Error generating item data with openAi:", error);
//     return null;
//   }
// };

// Service interval lines for a Home / Other item (free tier: up to 5). Throws if
// the AI call fails.

export const generateServiceIntervals = async (item, maxItems) => {
  const response = await openAiPost(
    "https://api.openai.com/v1/chat/completions",
    {
      model: process.env.CHAT_GPT_MODEL_NAME || "gpt-4o",
      messages: [
        { role: "system", content: "You are a helpful assistant." },
        { role: "user", content: buildServiceIntervalPrompt(item, maxItems) },
      ],
      max_tokens: 700,
      temperature: 0.7,
    },
  );

  return response.data.choices[0].message.content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

export const generateItemData = async (item) => {
  try {
    const isVehicle = item.category === "Vehicle";

    const vehicleIntervalPrompt = `
Generate a recommended service interval list for the following item.

- Category: ${item.category || "Unspecified"}
- Brand: ${item.brand}
- Model: ${item.model}
- Year: ${item.year_of_the_model || "Not available"}
- Engine: ${item.engine || "Not available"}
- Current Mileage: ${item.current_mileage || item.total_mileage || "Not available"}
- Purchase Date: ${item.purchase_date}

If it is not a vehicle, provide general maintenance intervals instead.
Make intervals specific to the brand and model where possible.

FORMAT RULES:
- Return a numbered list only.
- One service item per line, in exactly this format:
  1. Service Name - interval
- Maximum 12 items.
- No markdown, no bold, no asterisks, no bullet characters.
- No blank lines.
- No introduction sentence and no closing sentence.
`.trim();

    const serviceIntervalPrompt = isVehicle
      ? vehicleIntervalPrompt
      : buildServiceIntervalPrompt(item, 12);

    const serviceIntervalResponse = await openAiPost(
      "https://api.openai.com/v1/chat/completions",
      {
        model: process.env.CHAT_GPT_MODEL_NAME || "gpt-3.5-turbo",
        messages: [
          { role: "system", content: "You are a helpful assistant." },
          { role: "user", content: serviceIntervalPrompt },
        ],
        max_tokens: 700,
        temperature: 0.7,
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}`,
        },
      },
    );

    const service_intervals = serviceIntervalResponse.data.choices[0].message.content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const vehicleForumPrompt = `
You are Maintenance Genie, an automotive maintenance assistant.

Your task is NOT to list forums. Your task is to report maintenance recommendations
that owner communities have arrived at for this specific vehicle, where those
recommendations DIFFER from the manufacturer's published schedule.

──────────────────────────────
VEHICLE
──────────────────────────────
Year: ${item.year_of_the_model || "Not available"}
Make: ${item.brand || "Not available"}
Model: ${item.model || "Not available"}
Engine: ${item.engine || "Not available"}
Transmission: ${item.transmission || "Not available"}
Drivetrain: ${item.drivetrain || "Not available"}
Current Mileage: ${item.current_mileage || item.total_mileage || "Not available"}

──────────────────────────────
WHAT WE ARE LOOKING FOR
──────────────────────────────
Manufacturers publish a maintenance schedule. Over time, owners discover that some
of those intervals are too long and lead to premature failures. Owner forums and
enthusiast communities then converge on a shorter, safer interval based on real
world experience.

Example: the manufacturer specifies transmission fluid every 75,000 miles, but there
are widespread reports of transmission problems, so owner communities recommend
changing it every 30,000 miles instead.

That difference is the data we want.

──────────────────────────────
RULES
──────────────────────────────
1. Return between 3 and 5 recommendations. Quality matters far more than quantity.
   One real finding is better than three generic ones.
2. Base recommendations on widely reported owner community consensus for this
   specific vehicle. Consider year, engine, transmission and drivetrain.
3. Never invent a failure mode or an interval. Only report consensus you are
   confident is real and commonly discussed among owners of this vehicle.
4. Do NOT include engine oil, tire rotation, engine air filters, cabin air filters,
   brake fluid, wiper blades, or general fluid top-ups. These are routine items
   already covered by the standard maintenance schedule.
5. Generic advice such as "change fluids more often for longevity" is NOT a community
   finding. Only include an item when owners of this specific vehicle report an
   actual problem that the factory interval failed to prevent.
6. The "reason" must name the concrete symptom or failure owners report, for example
   "torque converter shudder" or "premature water pump bearing failure". Do not use
   vague benefits like "improves longevity" or "maintains performance".
7. "source_forum" is REQUIRED. Name the actual owner community where this is commonly
   discussed, using its real, well known name (for example "ToyotaNation",
   "Reddit r/Toyota"). Only name communities you are confident genuinely exist for
   this make. If you cannot confidently name one, use "Owner communities".
8. "source_url" is OPTIONAL and must be an empty string unless you are certain of a
   real URL. Never fabricate a URL, a thread title, or a link. A missing URL is never
   a reason to withhold a recommendation.
9. "confidence" must be "High", "Medium" or "Low", reflecting how widely the
   recommendation is reported.
10. Return an empty array if this vehicle has no known community recommendation that
    meets the bar above. An empty array is an acceptable answer. Never pad.
11. Use plain language an average vehicle owner will understand.
12. Return ONLY valid JSON. No markdown. No text outside the JSON.

──────────────────────────────
RETURN THIS EXACT JSON FORMAT
──────────────────────────────
{
  "forum_suggestions": [
    {
      "maintenance_item": "Transmission Fluid",
      "category": "Transmission",
      "manufacturer_interval": "Every 75,000 miles",
      "forum_recommended_interval": "Every 30,000 miles",
      "reason": "Owners report torque converter shudder and early transmission failure when the factory interval is followed.",
      "applies_to": "Automatic transmission models",
      "confidence": "High",
      "source_forum": "ToyotaNation",
      "source_url": ""
    }
  ]
}
    `.trim();

    const forumSuggestionPrompt = isVehicle
      ? vehicleForumPrompt
      : buildForumPrompt(item);

    const forumSuggestionResponse = await openAiPost(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o",
        messages: [{ role: "user", content: forumSuggestionPrompt }],
        max_tokens: 1500,
        temperature: 0.2,
        response_format: { type: "json_object" },
      },
      {
        keepModel: true, // this call has always used gpt-4o, whatever the model setting is
        headers: {
          Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}`,
        },
      },
    );

    const forumRaw = forumSuggestionResponse.data.choices[0].message.content;

    let forum_suggestions = [];
    try {
      const parsed = parseJsonResponse(forumRaw);
      const list = Array.isArray(parsed.forum_suggestions)
        ? parsed.forum_suggestions
        : [];

      forum_suggestions = list.map((s) => {
        const url = String(s.source_url || "").trim();
        return {
          ...s,
          source_forum:
            String(s.source_forum || "").trim() || "Owner communities",
          // only keep a URL if it at least looks like a real absolute link
          source_url: /^https?:\/\/\S+\.\S+/.test(url) ? url : "",
        };
      });
    } catch (err) {
      forum_suggestions = [];
    }

    return { service_intervals, forum_suggestions };
  } catch (error) {
    console.error("Error generating item data with openAi:", error.response?.data || error.message);
    return null;
  }
};
