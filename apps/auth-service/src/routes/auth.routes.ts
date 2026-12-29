import { Router, Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import jwt from "jsonwebtoken";
import { User } from "../models/user.js";
import { JwtPayload, UserRole } from "@gharsa/types";

const router = Router();
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signToken = (payload: JwtPayload) => {
  return jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: "7d" });
};

const getCookieOptions = () => {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
};

// 1. Google Login / Signup
router.post("/google", async (req: Request, res: Response) => {
  try {
    const { idToken } = req.body;
    if (!idToken) return res.status(400).json({ message: "idToken is required" });

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    if (!payload || !payload.email || !payload.sub) {
      return res.status(401).json({ message: "Invalid Google token" });
    }

    let user = await User.findOne({ email: payload.email });
    if (!user) {
      user = await User.create({
        googleId: payload.sub,
        email: payload.email,
        name: payload.name || "User",
        avatar: payload.picture,
        role: UserRole.BUYER,
        isOnboarded: false,
      });
    }

    const token = signToken({
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
    });

    res.cookie("token", token, getCookieOptions());

    return res.json({ user, token });
  } catch (err) {
    console.error("Google auth error:", err);
    return res.status(500).json({ message: "Authentication failed" });
  }
});

// 2. Select Role (Onboarding)
router.patch("/role", async (req: Request, res: Response) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId || typeof userId !== "string") {
      return res.status(401).json({ message: "Unauthorized: Missing user context" });
    }
    const { role } = req.body;
    const allowedRoles = [UserRole.BUYER, UserRole.SELLER, UserRole.RIDER];

    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: "Invalid role selection" });
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { role, isOnboarded: true },
      { new: true }
    );

    if (!user) return res.status(404).json({ message: "User not found" });

    const token = signToken({
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
    });

    res.cookie("token", token, getCookieOptions());

    return res.json({ user, token });
  } catch (err) {
    return res.status(500).json({ message: "Failed to update role" });
  }
});

// 3. Get Current User
router.get("/me", async (req: Request, res: Response) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId || typeof userId !== "string") {
      return res.status(401).json({ message: "Unauthorized: Missing user context" });
    }

    const user = await User.findById(userId).select("-__v");
    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({ user });
  } catch (err) {
    return res.status(500).json({ message: "Failed to fetch user" });
  }
});

export default router;