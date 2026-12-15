import httpStatus from 'http-status';
import { Request, Response } from 'express';
import * as userService from '../services/user.service';
import * as fileService from '../services/file.service';
import catchAsync from '../utils/catchAsync';
import ApiError from '../utils/ApiError';
import { toDoc } from '../db/serialize';

export const getUsers = catchAsync(async (req: Request, res: Response) => {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const skip = Number(req.query.skip) || 0;
  const search = req.query.search as string | undefined;

  const result = await userService.queryUsers(search, { limit, skip });
  res.send(result);
});

export const getUser = catchAsync(async (req: Request, res: Response) => {
  const user = await userService.getUserById(req.params.userId as string);
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  res.send(toDoc(user));
});

export const updateUser = catchAsync(async (req: Request, res: Response) => {
  const user = await userService.updateUserById(req.params.userId as string, req.body);
  res.send(toDoc(user));
});

export const deleteUser = catchAsync(async (req: Request, res: Response) => {
  await userService.deleteUserById(req.params.userId as string);
  res.status(httpStatus.NO_CONTENT).send();
});

export const getMe = catchAsync(async (req: any, res: Response) => {
  res.send(req.user);
});

export const updateMe = catchAsync(async (req: any, res: Response) => {
  const user = await userService.updateUserById(req.user.id, req.body);
  res.send(toDoc(user));
});

export const updateAvatar = catchAsync(async (req: any, res: Response) => {
  if (!req.file) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Please upload an image file');
  }
  const userId = req.user.id;
  const file = await fileService.processFileUpload(req.file, userId, 'image');

  const user = await userService.updateUserById(userId, { avatar: file.url });
  res.send({ user: toDoc(user), avatar: file.url });
});
