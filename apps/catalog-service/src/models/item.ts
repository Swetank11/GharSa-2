import mongoose, { Schema, Document } from "mongoose";

export enum FoodType {
  VEG = "VEG",
  NON_VEG = "NON_VEG",
}

export enum ItemUnit {
  PLATE = "PLATE",
  BOWL = "BOWL",
  PIECE = "PIECE",
  PACK = "PACK",
  KG = "KG",
  GRAM = "GRAM",
  LITRE = "LITRE",
  ML = "ML",
}

export interface IItem extends Document {
  sellerId: string;
  name: string;
  description: string;
  price: number;
  category: string;
  foodType: FoodType;
  unit: ItemUnit;
  quantity: number;
  stock: number;
  isAvailable: boolean;
  imageUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ItemSchema = new Schema<IItem>(
  {
    sellerId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    price: { type: Number, required: true, min: 0 },
    category: { type: String, required: true, trim: true, lowercase: true, index: true },
    foodType: {
      type: String,
      enum: Object.values(FoodType),
      required: true,
      index: true,
    },
    unit: {
      type: String,
      enum: Object.values(ItemUnit),
      required: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 0.01,
    },
    stock: { type: Number, required: true, min: 0, default: 0 },
    isAvailable: { type: Boolean, default: true, index: true },
    imageUrl: { type: String, default: "" },
  },
  { timestamps: true }
);

export const Item = mongoose.model<IItem>("Item", ItemSchema);