import prisma from "../../prisma/prisma.js";
import type { User } from "../../generated/prisma/client.js";
import type { RegisterUserInput } from "./auth.types.js";

class AuthRepository {

   async findUserByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({
        where : {
            email : email
        }
    }) ;
   }

   async createUser(input: RegisterUserInput): Promise<User> {
    return prisma.user.create({
        data :{
            name : input.name,
            email : input.email,
            password : input.password
        }
    })
   }

   


}


export default new AuthRepository()
