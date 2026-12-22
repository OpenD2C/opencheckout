-- AlterTable
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "checkoutSkipMapmyindiaEnabled" BOOLEAN DEFAULT false;
