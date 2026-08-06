import { z } from "zod";

export const registerUserSchema = z.object({
    name: z.string().min(2).max(100),
    email: z.email(),
    password: z.string().min(6).max(100)
});

export const LoginUserSchema = z.object({
    email : z.string().email(),
    password : z.string().min(6).max(100)
})