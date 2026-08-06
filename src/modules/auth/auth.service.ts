import AuthRepository from "./auth.repository.js";
import type { RegisterUserInput ,LoginUserInput } from "./auth.types.js";
import { hashPassword , decodePassword } from "../../utils/password.js";
import { HttpError } from "../../utils/http-error.js";

class AuthService {
 
    async registerUserService(input:RegisterUserInput){
        const {name,email,password} = input ;
        const  isUserExist = await AuthRepository.findUserByEmail(email)
        if(isUserExist){
          
            throw new HttpError(409, "User already exists with this email") ;
        }

        const hashedPassword = await hashPassword(password);
        const  newUser = await AuthRepository.createUser({
            name : name,
            email : email,
            password : hashedPassword
        })


        return newUser ;

    }

    async LoginUserService(input:LoginUserInput){
       

        const  {email , password} = input ;
      const   isUserExist = await AuthRepository.findUserByEmail(email);
      if(!isUserExist){
        throw new HttpError(404, "User not found");
      }

      const isPasswordMatch = await decodePassword(password);
      if(!isPasswordMatch){
        throw new HttpError(401, "Invalid password");
      }
      return isUserExist ;
    }

         
        




     
}

export  default new AuthService()