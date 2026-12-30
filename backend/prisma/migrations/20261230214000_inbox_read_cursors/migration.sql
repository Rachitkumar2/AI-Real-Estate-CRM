CREATE TABLE "InboxReadCursor" (
    "userId" TEXT NOT NULL,
    "conversationKey" TEXT NOT NULL,
    "through" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InboxReadCursor_pkey" PRIMARY KEY ("userId", "conversationKey"),
    CONSTRAINT "InboxReadCursor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
