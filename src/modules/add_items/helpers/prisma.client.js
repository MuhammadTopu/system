import { PrismaClient } from "@prisma/client";

// One client shared by all the add_items services.
export const prisma = new PrismaClient();
