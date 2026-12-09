-- Driver ↔ passenger trip chat
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "conversation" VARCHAR(80) NOT NULL,
    "sender_id" UUID NOT NULL,
    "sender_role" VARCHAR(20) NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_messages_conversation_created_at_idx" ON "chat_messages"("conversation", "created_at");
