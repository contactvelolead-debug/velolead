/**
 * All reads and writes are scoped to an orgId.
 */
import { db } from "@/db/prisma";
import type { Direction, Prisma } from "@prisma/client";

export const messageRepo = {
  create: (data: {
    orgId:          string;
    conversationId: string;
    direction:      Direction;
    channel:        string;
    body:           string;
    metadata?:      Prisma.InputJsonValue;
  }) =>
    db.message.create({ data }),

  findByConversation: (orgId: string, conversationId: string) =>
    db.message.findMany({
      where:   { conversationId, orgId }, // orgId guards against forged conversationId
      orderBy: { sentAt: "asc" },
    }),
};
