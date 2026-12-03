-- CreateEnum
CREATE TYPE "ChatChannel" AS ENUM ('PUBLIC', 'WOLVES', 'DEAD', 'POST_GAME');

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "channel" "ChatChannel" NOT NULL,
    "authorId" UUID NOT NULL,
    "clientMessageId" UUID NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatMessage_gameId_channel_createdAt_id_idx" ON "ChatMessage"("gameId", "channel", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_gameId_channel_authorId_clientMessageId_key" ON "ChatMessage"("gameId", "channel", "authorId", "clientMessageId");

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorId_gameId_fkey" FOREIGN KEY ("authorId", "gameId") REFERENCES "GameParticipant"("id", "gameId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_nonempty_text" CHECK (char_length(btrim("text")) BETWEEN 1 AND 1000);
