import mongoose, { Schema, Document } from "mongoose";

export interface ITelegramLink extends Document {
  telegramUserId: string;
  sellerId: string;
  createdAt: Date;
  updatedAt: Date;
}

const TelegramLinkSchema = new Schema<ITelegramLink>(
  {
    telegramUserId: { type: String, required: true, unique: true, index: true },
    sellerId: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

export const TelegramLink = mongoose.model<ITelegramLink>(
  "TelegramLink",
  TelegramLinkSchema
);