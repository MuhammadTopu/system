// HTTP layer for /api/items: reads the request, calls a service, sends its
// { status, body } reply. No business logic here.
import * as items from "./services/item.service.js";
import * as questions from "./services/question.service.js";
import * as tasks from "./services/task.service.js";
import * as receipts from "./services/receipt.service.js";

// Everything a service may need from the request.
const toContext = (req) => ({
  userId: req.user?.userId,
  params: req.params,
  query: req.query,
  body: req.body,
  file: req.file,
});

const handle = (service) => async (req, res) => {
  try {
    const { status, body } = await service(toContext(req));
    return res.status(status).json(body);
  } catch (error) {
    console.error("Unhandled error in items controller:", error);
    return res
      .status(500)
      .json({ message: "Internal server error", error: error.message });
  }
};

// items
export const addItem = handle(items.addItem);
export const getAllItems = handle(items.getAllItems);
export const getItemById = handle(items.getItemById);
export const generateItemPremiumData = handle(items.generateItemPremiumData);
export const deleteItem = handle(items.deleteItem);

// questions and answers
export const generateQuestions = handle(questions.generateQuestions);
export const submitAnswers = handle(questions.submitAnswers);

// tasks
export const generateTasks = handle(tasks.generateTasks);
export const getAllTasksForAnItem = handle(tasks.getAllTasksForAnItem);
export const getAlltasksForAuser = handle(tasks.getAlltasksForAuser);
export const changeTaskStatus = handle(tasks.changeTaskStatus);
export const deleteTask = handle(tasks.deleteTask);

// receipts
export const uploadReceipt = handle(receipts.uploadReceipt);
