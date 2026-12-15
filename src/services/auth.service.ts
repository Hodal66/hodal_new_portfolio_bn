import httpStatus from 'http-status';
import { getUserByEmail, comparePassword, User } from './user.service';
import ApiError from '../utils/ApiError';

/**
 * Login with email and password
 * Returns the user if credentials are valid (status check is done in controller)
 */
export const loginUserWithEmailAndPassword = async (email: string, password: string): Promise<User> => {
  const user = await getUserByEmail(email);
  if (!user || !(await comparePassword(user, password))) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Incorrect email or password');
  }
  return user;
};
