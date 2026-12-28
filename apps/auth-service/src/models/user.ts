import mongoose, {Schema,Document} from "mongoose";
import {UserRole} from "@gharsa/types";

export interface IUser extends Document
{
    googleId: string;
    email: string;
    name: string;
    avatar?: string;
    role: UserRole;
    isOnboarded: boolean;
    telegramId: string;
    createdAt: Date; 
}

const UserSchema =new Schema<IUser>(
    {
      googleId: { type:String, required: true,unique: true},
      email: {type: String, required: true, unique:true},
      name: {type: String, required: true},
      avatar:{type: String },
      role:{
         type: String,
         enum: Object.values(UserRole),
         default: UserRole.BUYER,         
      },
      isOnboarded: {type: Boolean, default: false},
      telegramId: {type: String},
    },
    {
        timestamps: true

    }
);

export const User=mongoose.model<IUser>("User",UserSchema);