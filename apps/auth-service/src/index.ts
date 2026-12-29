import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import authRoutes from "./routes/auth.routes.js";

const app= express();
const PORT= process.env.PORT || 4001;

const allowedOrigins = [
  "http://localhost:3000",
  "https://gharsaweb.vercel.app",
  ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : []),
];

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.get("/health",(req,res)=>
{
    res.json({service: "auth-service", status:"ok"});
});

app.use("/api/auth",authRoutes);

mongoose
   .connect(process.env.MONGO_URI!)
   .then(()=>
    { 
    console.log("Auth Service connected to MongoDB");
    app.listen(PORT, ()=>console.log(`Auth service running on port ${PORT}`));
    })
    .catch((err)=>
    {
        console.log("MongoDB connection error:",err);
        process.exit(1);
    });

   
