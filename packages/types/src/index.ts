export enum UserRole {
  BUYER = "BUYER",
  SELLER = "SELLER",
  RIDER = "RIDER",
  OFFICE = "OFFICE",
}

export interface JwtPayload {
  userId: string;
  email: string;
  role: UserRole;
}

export interface RabbitMQEvent<T = unknown> {
  event: string;
  timestamp: string;
  data: T;
}