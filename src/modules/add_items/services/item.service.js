import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { prisma } from "../helpers/prisma.client.js";
import { validateItemBody } from "../../validations/joi.validations.js";
import { toItemSummary, toItemDetail } from "../dto/item.dto.js";
import { notifyUser, NOTIFICATION_TYPES } from "../../notification/notification.service.js";
import { openAiPost } from "../../../common/helper/openai.helper.js";
import { isUserPremium } from "../../../common/helper/subscription.helper.js";
import { reply } from "../../../common/helper/service.result.js";
import { generateItemData, generateServiceIntervals } from "./item.ai.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// export const addItem = async (req, res) => {
//   try {
//     const { error, value } = itemSchema.validate(req.body);

//     if (error) {
//       return res.status(400).json({ message: error.details[0].message });
//     }

//     const {
//       name,
//       category,
//       brand,
//       model,
//       year_of_the_model,
//       purchase_date,
//       total_mileage,
//     } = value;

//     if(category != 'Home' && category != 'Vehicle' && category != 'Appliance' && category != 'Electronics' && category != 'Custom'){
//       return res.status(400).json({ message: "Invalid category" });
//     }

//     const formattedPurchaseDate = purchase_date
//       ? new Date(purchase_date)
//       : null;
//     // const formattedLastServiceDate = last_service_date ? new Date(last_service_date) : null;
//     const mileage = total_mileage ? parseFloat(total_mileage) : null;

//     const userId = req.user?.userId;
//     if (!userId) {
//       return res.status(400).json({ message: "User ID is required" });
//     }

//     const user = await prisma.user.findUnique({
//       where: { id: userId },
//       select: { is_subscribed: true, role: true },
//     });

//     if (!user) {
//       return res.status(404).json({ message: "User not found" });
//     }

//     const { is_subscribed, role } = user;

//     // Create new item in the database
//     const newItem = await prisma.item.create({
//       data: {
//         name,
//         brand,
//         model,
//         purchase_date: formattedPurchaseDate,
//         total_mileage: mileage,
//         year_of_the_model,
//         category,
//         image_url: req.file ? req.file.filename : null,
//         user_id: userId,
//       },
//     });

//     let generatedData;

//     // Generate additional data based on user subscription and role
//     if (is_subscribed === true && role === "premium") {
//       generatedData = await generateItemData(req.body);
//     } else {
//       const serviceIntervalPrompt = `
//         Based on the following item details, generate recommended service intervals:
//         - Category: ${category || "Unspecified"}
//         - Brand: ${brand}
//         - Model: ${model}
//         - Total Mileage: ${total_mileage}
//         - Purchase Date: ${purchase_date}
//         Please provide a list of recommended service intervals (e.g., every X miles or every Y months).
//       `;

//       const serviceIntervalResponse = await axios.post(
//         "https://api.openai.com/v1/chat/completions",
//         {
//           model: process.env.CHAT_GPT_MODEL_NAME || "gpt-3.5-turbo",
//           messages: [
//             { role: "system", content: "You are a helpful assistant." },
//             { role: "user", content: serviceIntervalPrompt },
//           ],
//           max_tokens: 200,
//         },
//         {
//           headers: { Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}` },
//         },
//       );

//       generatedData = {
//         service_intervals:
//           serviceIntervalResponse.data.choices[0].message.content.split("\n"),
//       };
//     }

//     if (generatedData) {
//       const updatedItem = await prisma.item.update({
//         where: { id: newItem.id },
//         data: {
//           service_intervals: generatedData.service_intervals,
//           forum_suggestions: generatedData.forum_suggestions || [],
//         },
//       });

//       const imageUrl = req.file
//         ? `http://localhost:8070/uploads/${req.file.filename}`
//         : null;

//       return res.status(201).json({
//         success: true,
//         message: "Item added successfully with generated data",
//         item: updatedItem,
//         imageUrl,
//       });
//     } else {
//       return res
//         .status(500)
//         .json({ message: "Failed to generate additional data for item" });
//     }
//   } catch (error) {
//     console.error("Error adding item:", error);

//     if (req.file) {
//       fs.unlinkSync(path.join(__dirname, "../../../uploads", req.file.filename));
//     }

//     return res
//       .status(500)
//       .json({ message: "Internal server error", error: error.message });
//   }
// };

export const addItem = async ({ userId, body, file }) => {
  try {
    const { error, value } = validateItemBody(body);

    if (error) {
      return reply(400, { message: error });
    }

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      return reply(404, { message: "User not found" });
    }

    const imageUrl = file
      ? `${process.env.MEDIA_URL || "http://localhost:8070"}/uploads/${file.filename}`
      : null;

    // Home and Other: saved as-is. Questions, answers and tasks follow (premium).
    if (value.category !== "Vehicle") {
      const base = {
        name: value.name,
        category: value.category,
        image_url: file ? file.filename : null,
        user_id: userId,
        current_date: new Date(),
        user_notes: value.user_notes || null,
      };

      const data =
        value.category === "Home"
          ? {
              ...base,
              property_type: value.property_type,
              year_of_the_model: value.year_of_the_model || null,
              zip_code: value.zip_code || null,
              own_or_rent: value.own_or_rent || null,
              systems: value.systems || [],
            }
          : {
              ...base,
              group: value.group || null,
              sub_category: value.sub_category || null,
              description: value.description || null,
              due_date: value.due_date ? new Date(value.due_date) : null,
              repeat: value.repeat || null,
              reminder: value.reminder || null,
            };

      // Same as Vehicle: everyone gets service intervals (5 for free users, up to
      // 12 for premium) and premium users also get forum suggestions. Nothing is
      // saved unless the AI call succeeds.
      let generated = null;
      const isPremiumUser = await isUserPremium(userId);
      if (isPremiumUser) {
        generated = await generateItemData(data); // null on failure
      } else {
        try {
          generated = {
            service_intervals: await generateServiceIntervals(data, 5),
            forum_suggestions: [],
          };
        } catch (aiError) {
          console.error(
            "Error generating service intervals:",
            aiError.response?.data || aiError.message,
          );
        }
      }

      if (!generated) {
        if (file) {
          const filePath = path.join(__dirname, "../../../uploads", file.filename);
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        }
        return reply(500, { message: "Failed to generate additional data for item" });
      }

      const created = await prisma.item.create({
        data: {
          ...data,
          service_intervals: generated.service_intervals,
          forum_suggestions: generated.forum_suggestions || [],
          premium_generated: isPremiumUser,
        },
      });

      notifyUser(userId, {
        title: "Item added",
        body: `${created.name} was added successfully.`,
        type: NOTIFICATION_TYPES.ITEM_ADDED,
        entityId: created.id,
        data: { itemId: created.id },
      });

      return reply(201, {
        success: true,
        message: "Item added successfully with generated data",
        item: toItemDetail(created),
        imageUrl,
      });
    }

    const {
      name,
      category,
      brand,
      model,
      year_of_the_model,
      purchase_date,
      total_mileage,
      engine,
      transmission,
      drivetrain,
      current_mileage,
      average_mileage_per_year,
      user_notes,
    } = value;

    const formattedPurchaseDate = purchase_date
      ? new Date(purchase_date)
      : null;
    const mileage = total_mileage ? parseFloat(total_mileage) : null;
    const currentMileage = current_mileage ? parseFloat(current_mileage) : null;
    const avgMileagePerYear = average_mileage_per_year
      ? parseFloat(average_mileage_per_year)
      : null;

    const isPremium = await isUserPremium(userId);

    // Built first, saved only after AI generation succeeds, so a failed
    // generation never leaves a half-created item behind.
    const itemData = {
      name,
      brand,
      model,
      purchase_date: formattedPurchaseDate,
      total_mileage: mileage,
      year_of_the_model,
      category,
      image_url: file ? file.filename : null,
      user_id: userId,
      engine: engine || null,
      transmission: transmission || null,
      drivetrain: drivetrain || null,
      current_mileage: currentMileage,
      average_mileage_per_year: avgMileagePerYear,
      current_date: new Date(),
      user_notes: user_notes || null,
    };

    let generatedData = null;

    if (isPremium) {
      // generateItemData returns null on failure
      generatedData = await generateItemData(itemData);
    } else {
      try {
      const serviceIntervalPrompt = `
Generate a recommended service interval list for the following item.

- Category: ${category || "Unspecified"}
- Brand: ${brand}
- Model: ${model}
- Year: ${year_of_the_model || "Not available"}
- Engine: ${engine || "Not available"}
- Current Mileage: ${currentMileage || mileage || "Not available"}
- Purchase Date: ${purchase_date}

If it is not a vehicle, provide general maintenance intervals instead.
Make intervals specific to the brand and model where possible.

FORMAT RULES:
- Return a numbered list only.
- One service item per line, in exactly this format:
  1. Service Name - interval
- Maximum 5 items.
- No markdown, no bold, no asterisks, no bullet characters.
- No blank lines.
- No introduction sentence and no closing sentence.
`.trim();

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

      generatedData = {
        service_intervals: serviceIntervalResponse.data.choices[0].message.content
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
        forum_suggestions: [],
      };
      } catch (aiError) {
        console.error(
          "Error generating service intervals:",
          aiError.response?.data || aiError.message,
        );
        generatedData = null;
      }
    }

    if (generatedData) {
      const updatedItem = await prisma.item.create({
        data: {
          ...itemData,
          service_intervals: generatedData.service_intervals,
          // now stored as structured JSON, not a string array
          forum_suggestions: generatedData.forum_suggestions || [],
          premium_generated: isPremium,
        },
      });

      notifyUser(userId, {
        title: "Item added",
        body: `${updatedItem.name} was added successfully.`,
        type: NOTIFICATION_TYPES.ITEM_ADDED,
        entityId: updatedItem.id,
        data: { itemId: updatedItem.id },
      });

      return reply(201, {
        success: true,
        message: "Item added successfully with generated data",
        item: toItemDetail(updatedItem),
        imageUrl,
      });
    } else {
      // nothing was saved; drop the uploaded image too
      if (file) {
        const filePath = path.join(__dirname, "../../../uploads", file.filename);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      return reply(500, { message: "Failed to generate additional data for item" });
    }
  } catch (error) {
    console.error("Error adding item:", error.response?.data || error.message);

    if (file) {
      const filePath = path.join(__dirname, "../../../uploads", file.filename);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }

    return reply(500, { message: "Internal server error", error: error.message });
  }
};

// export const addItem = async (req, res) => {
//   try {
//     const { error, value } = itemSchema.validate(req.body);

//     if (error) {
//       return res.status(400).json({ message: error.details[0].message });
//     }

//     const {
//       name,
//       category,
//       brand,
//       model,
//       year_of_the_model,
//       purchase_date,
//       total_mileage,
//       engine,
//       transmission,
//       drivetrain,
//       current_mileage,
//       average_mileage_per_year,
//       user_notes,
//     } = value;

//     if (
//       category != "Home" &&
//       category != "Vehicle" &&
//       category != "Appliance" &&
//       category != "Electronics" &&
//       category != "Custom"
//     ) {
//       return res.status(400).json({ message: "Invalid category" });
//     }

//     const formattedPurchaseDate = purchase_date
//       ? new Date(purchase_date)
//       : null;
//     const mileage = total_mileage ? parseFloat(total_mileage) : null;
//     const currentMileage = current_mileage ? parseFloat(current_mileage) : null;
//     const avgMileagePerYear = average_mileage_per_year
//       ? parseFloat(average_mileage_per_year)
//       : null;

//     const userId = req.user?.userId;
//     if (!userId) {
//       return res.status(400).json({ message: "User ID is required" });
//     }

//     const user = await prisma.user.findUnique({
//       where: { id: userId },
//       select: { is_subscribed: true, role: true },
//     });

//     if (!user) {
//       return res.status(404).json({ message: "User not found" });
//     }

//     const { is_subscribed, role } = user;

//     // Create new item in the database
//     const newItem = await prisma.item.create({
//       data: {
//         name,
//         brand,
//         model,
//         purchase_date: formattedPurchaseDate,
//         total_mileage: mileage,
//         year_of_the_model,
//         category,
//         image_url: req.file ? req.file.filename : null,
//         user_id: userId,
//         engine: engine || null,
//         transmission: transmission || null,
//         drivetrain: drivetrain || null,
//         current_mileage: currentMileage,
//         average_mileage_per_year: avgMileagePerYear,
//         current_date: new Date(),
//         user_notes: user_notes || null,
//       },
//     });

//     let generatedData;

//     // Generate additional data based on user subscription and role
//     if (is_subscribed === true && role === "premium") {
//       generatedData = await generateItemData(req.body);
//     } else {
//       const serviceIntervalPrompt = `
//         Based on the following item details, generate recommended service intervals:
//         - Category: ${category || "Unspecified"}
//         - Brand: ${brand}
//         - Model: ${model}
//         - Total Mileage: ${total_mileage}
//         - Purchase Date: ${purchase_date}
//         Please provide a list of recommended service intervals (e.g., every X miles or every Y months).
//       `;

//       const serviceIntervalResponse = await axios.post(
//         "https://api.openai.com/v1/chat/completions",
//         {
//           model: process.env.CHAT_GPT_MODEL_NAME || "gpt-3.5-turbo",
//           messages: [
//             { role: "system", content: "You are a helpful assistant." },
//             { role: "user", content: serviceIntervalPrompt },
//           ],
//           max_tokens: 200,
//         },
//         {
//           headers: {
//             Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY || process.env.CHAT_GPT_FALL_BACK_API_KEY}`,
//           },
//         },
//       );

//       generatedData = {
//         service_intervals:
//           serviceIntervalResponse.data.choices[0].message.content.split("\n"),
//       };
//     }

//     if (generatedData) {
//       const updatedItem = await prisma.item.update({
//         where: { id: newItem.id },
//         data: {
//           service_intervals: generatedData.service_intervals,
//           forum_suggestions: generatedData.forum_suggestions || [],
//         },
//       });

//       const imageUrl = req.file
//         ? `http://localhost:8070/uploads/${req.file.filename}`
//         : null;

//       return res.status(201).json({
//         success: true,
//         message: "Item added successfully with generated data",
//         item: updatedItem,
//         imageUrl,
//       });
//     } else {
//       return res
//         .status(500)
//         .json({ message: "Failed to generate additional data for item" });
//     }
//   } catch (error) {
//     console.error("Error adding item:", error);

//     if (req.file) {
//       fs.unlinkSync(path.join(__dirname, "../../../uploads", req.file.filename));
//     }

//     return res
//       .status(500)
//       .json({ message: "Internal server error", error: error.message });
//   }
// };

// POST /api/items/:id/generate
// For an item added while the user was free (premium_generated = false): generates
// the premium data (full service intervals, forum suggestions), saves it and sets
// premium_generated = true. Works once per item. Questions and tasks stay on their
// own endpoints.
export const generateItemPremiumData = async ({ userId, params }) => {
  try {
    const { id } = params;

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const item = await prisma.item.findUnique({ where: { id } });

    if (!item) return reply(404, { message: "Item not found" });

    if (item.user_id !== userId) {
      return reply(403, { message: "You do not have access to this item" });
    }

    if (!(await isUserPremium(userId))) {
      return reply(403, {
        success: false,
        premiumRequired: true,
        message: "Upgrade to Premium to generate this data.",
      });
    }

    const alreadyGenerated = {
      success: false,
      alreadyGenerated: true,
      message: "This item already has its premium data.",
    };

    if (item.premium_generated) return reply(409, alreadyGenerated);

    const generated = await generateItemData(item); // null on failure

    if (!generated) {
      return reply(500, { message: "Failed to generate additional data for item" });
    }

    // Only writes while the flag is still false, so two requests at the same time
    // cannot both save.
    const { count } = await prisma.item.updateMany({
      where: { id, premium_generated: false },
      data: {
        service_intervals: generated.service_intervals,
        forum_suggestions: generated.forum_suggestions || [],
        premium_generated: true,
      },
    });

    if (count === 0) return reply(409, alreadyGenerated);

    const updated = await prisma.item.findUnique({ where: { id } });

    return reply(200, {
      success: true,
      message: "Item data generated successfully",
      item: toItemDetail(updated),
    });
  } catch (error) {
    console.error("Error generating item data:", error);
    return reply(500, { message: "Failed to generate item data" });
  }
};

export const getAllItems = async ({ userId }) => {
  try {
    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const items = await prisma.item.findMany({
      where: { user_id: userId },
      orderBy: { created_at: "desc" },
    });

    if (items.length === 0) {
      return reply(404, { message: "No items found for this user" });
    }

    return reply(200, {
      success: true,
      message: "Items retrieved successfully",
      items: items.map(toItemSummary),
    });
  } catch (error) {
    console.error("Error retrieving items:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};
export const getItemById = async ({ userId, params }) => {
  try {
    const { id } = params;

    if (!id) {
      return reply(400, { message: "Item ID is required" });
    }

    const item = await prisma.item.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            email: true,
            name: true,
          },
        },
      },
    });

    if (!item) {
      return reply(404, { message: "Item not found" });
    }

    if (item.user_id !== userId) {
      return reply(403, { message: "You do not have access to this item" });
    }

    return reply(200, {
      success: true,
      message: "Item retrieved successfully",
      item: { ...toItemDetail(item), user: item.user },
    });
  } catch (error) {
    console.error("Error retrieving item:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};

//delete an item for an user
export const deleteItem = async ({ userId, params }) => {
  try {
    const { id } = params;
    if (!id) {
      return reply(400, { message: "Item ID is required" });
    }

    if (!userId) {
      return reply(400, { message: "User ID is required" });
    }

    const item = await prisma.item.findUnique({ where: { id } });
    if (!item) {
      return reply(404, { message: "Item not found" });
    }

    if (item.user_id !== userId) {
      return reply(403, { message: "You are not authorized to delete this item" });
    }

    // Delete related data first
    await prisma.tasks.deleteMany({ where: { item_id: id } });
    await prisma.questions.deleteMany({ where: { itemId: id } });

    // Now delete the item
    await prisma.item.delete({ where: { id } });

    return reply(200, { success: true, message: "Item deleted successfully" });
  } catch (error) {
    console.error("Error deleting item:", error.response?.data || error.message);
    return reply(500, { message: "Internal server error", error: error.message });
  }
};
