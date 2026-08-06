import bcrypt from "bcrypt";

export const hashPassword = async (
    password: string
): Promise<string> => {

    const saltRounds = 10;

    const hashedPassword = await bcrypt.hash(
        password,
        saltRounds
    );

    return hashedPassword;
};

export const decodePassword  = async (
    password :string
):Promise<boolean> => {
    const isPasswordMatch = await bcrypt.compare(
        password,
        password
    );

    return isPasswordMatch;
};
