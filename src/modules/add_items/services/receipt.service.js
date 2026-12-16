import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";
import Tesseract from "tesseract.js";
import { prisma } from "../helpers/prisma.client.js";
import { openAiPost } from "../../../common/helper/openai.helper.js";
import { reply } from "../../../common/helper/service.result.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const uploadReceipt = async ({ userId, params, file }) => {
  try {
    const { id } = params;

    if (!file) {
      return reply(400, { message: "No file uploaded" });
    }

    const uploadedPath = path.join(__dirname, "../../../uploads", file.filename);
    const discardUpload = () => {
      if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
    };

    const task = await prisma.tasks.findUnique({ where: { id } });

    if (!task) {
      discardUpload();
      return reply(404, { message: "Task not found" });
    }

    // only the owner of the task may attach a receipt to it
    if (task.user_id !== userId) {
      discardUpload();
      return reply(403, { message: "You do not have access to this task" });
    }

    const localPath = path.join(__dirname, "../../../uploads", file.filename);
    const resizedImageBuffer = await sharp(localPath)
      .resize({ width: 1000 })
      .toBuffer();

    const base64Image = `data:image/png;base64,${resizedImageBuffer.toString("base64")}`;

    const ocrResult = await Tesseract.recognize(resizedImageBuffer, "eng");
    const extractedText = ocrResult.data.text.trim();

    // console.log("OCR Extracted Text:", extractedText.slice(0, 500));

    const prompt = `
You are looking at a scanned maintenance or service receipt. Here's the extracted text:

"""
${extractedText}
"""

From this, identify any services or maintenance tasks that were performed — even if it's just a car wash.

Please return up to 5 services in this format:

{
  "maintenance_history": [
    "Service Name: mm/dd/yyyy"
  ]
}

If a date is not present, use "unknown date".  
If you can't find any services, respond with: { "maintenance_history": [] }
`;

    const gptResponse = await openAiPost(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: {
                  url: base64Image,
                },
              },
            ],
          },
        ],
        max_tokens: 1000,
      },
      {
        // the receipt scanner needs a vision model, so the dashboard model is not applied
        keepModel: true,
        headers: {
          Authorization: `Bearer ${process.env.CHAT_GPT_API_KEY}`,
          "Content-Type": "application/json",
        },
      },
    );

    let raw = gptResponse.data.choices[0].message.content.trim();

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
      console.error("JSON parse failed:", raw);
      return reply(422, {
        message:
          "Invalid JSON returned from GPT. Please reupload a clearer image.",
      });
    }

    const history = parsed.maintenance_history || [];

    if (!history.length) {
      return reply(400, {
        message: "Could not extract readable data. Please try another receipt.",
      });
    }

    const updatedTask = await prisma.tasks.update({
      where: { id },
      data: {
        maintenance_history: history,
        receipt_url: file.filename,
        last_date: new Date(),
      },
    });

    return reply(200, {
      success: true,
      message: "Receipt uploaded and maintenance history updated.",
      task: updatedTask,
      receiptUrl: `${process.env.BASE_URL}/uploads/${file.filename}`,
    });
  } catch (error) {
    console.error("Error in uploadReceipt:", error.response?.data || error.message);

    if (file) {
      const leftover = path.join(__dirname, "../../../uploads", file.filename);
      if (fs.existsSync(leftover)) fs.unlinkSync(leftover);
    }

    return reply(500, {
      message: "Internal server error",
      error: error.message,
    });
  }
};
