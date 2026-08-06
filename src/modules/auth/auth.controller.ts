import type { Request, Response } from "express";
import { registerUserSchema } from "./auth.validation.js";
import authService from "./auth.service.js";
import { HttpError } from "../../utils/http-error.js";

const registerUser =  async (req : Request , res : Response) => {
      try {
        const data = req.body ;
       // console.log(data);
        const validatedData = registerUserSchema.safeParse(data);
        console.log(validatedData);
        if (!validatedData.success) {
            return res.status(400).json({
                message: "Invalid input data",
                errors: validatedData.error.issues.map((issue) => ({
                    path: issue.path.join("."),
                    message: issue.message,
                })),
            });
        }
        const newUser = await authService.registerUserService(validatedData.data);
        const { password: _password, ...safeUser } = newUser;
        console.log(newUser);
        return res.status(201).json({
            message: "User registered successfully",
            data: safeUser,
        });

      }catch(err){
        if (err instanceof HttpError) {
            return res.status(err.status).json({
                message : err.message
            })
        }
        res.status(500).json({
            message : "Internal server error",
            error : err instanceof Error ? err.message : "Unknown error"

        })
      }
}


const loginUser = async (req : Request , res : Response) =>{
    
    const data = req.body ;
    try {

        const validationResult = registerUserSchema.safeParse(data);
        if (!validationResult.success) {
            return res.status(400).json({
                message: "Invalid input data",
                errors: validationResult.error.issues.map((issue) => ({
                    path: issue.path.join("."),
                    message: issue.message,
                })),
            });
        }
        const loggedInUser = await authService.LoginUserService(validationResult.data);
        const { password: _password, ...safeUser } = loggedInUser;
        return res.status(200).json({
            message: "User logged in successfully",
            data: safeUser,
        });

    }catch(err){
        res.status(500).json({
            message : "Internal server error",
            error : err instanceof Error ? err.message : "Unknown error"
        })
    }
    
}

export {registerUser , loginUser}