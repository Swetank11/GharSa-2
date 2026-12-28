import mongoose, { Schema, Document } from "mongoose";

export enum DeliveryStatus {
  UNASSIGNED = "UNASSIGNED",
  ASSIGNED = "ASSIGNED",
  PICKED_UP = "PICKED_UP",
  DELIVERED = "DELIVERED",
  CANCELLED = "CANCELLED",
}

export interface ILocation {
  type: "Point";
  coordinates: [number, number]; // [longitude, latitude]
  updatedAt: Date;
}

export interface IDelivery extends Document {
  orderId: string;
  sellerId: string;
  riderId: string | null;
  pickupAddress: string;
  deliveryAddress: string;
  notes: string;
  itemCount: number;
  status: DeliveryStatus;
  currentLocation: ILocation | null;
  assignedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const LocationSchema = new Schema<ILocation>(
  {
    type: {
      type: String,
      enum: ["Point"],
      required: true,
      default: "Point",
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (coords: number[]) =>
          Array.isArray(coords) &&
          coords.length === 2 &&
          Number.isFinite(coords[0]) &&
          Number.isFinite(coords[1]) &&
          coords[0] >= -180 &&
          coords[0] <= 180 &&
          coords[1] >= -90 &&
          coords[1] <= 90,
        message: "coordinates must be [longitude, latitude] within valid ranges",
      },
    },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const DeliverySchema = new Schema<IDelivery>(
  {
    orderId: { type: String, required: true, unique: true },
    sellerId: { type: String, required: true, index: true },
    riderId: { type: String, default: null, index: true },
    pickupAddress: { type: String, required: true, trim: true },
    deliveryAddress: { type: String, required: true, trim: true },
    notes: { type: String, default: "", trim: true },
    itemCount: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: Object.values(DeliveryStatus),
      default: DeliveryStatus.UNASSIGNED,
      index: true,
    },
    currentLocation: { type: LocationSchema, default: null },
    assignedAt: { type: Date, default: null },
    pickedUpAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Speeds up the rider queue query (UNASSIGNED + riderId: null, oldest first)
DeliverySchema.index({ status: 1, riderId: 1, createdAt: 1 });

// Geospatial index for future nearby / radius queries (skips null values)
DeliverySchema.index({ currentLocation: "2dsphere" });

export const Delivery = mongoose.model<IDelivery>("Delivery", DeliverySchema);