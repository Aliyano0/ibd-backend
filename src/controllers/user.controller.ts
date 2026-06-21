import type { Request, Response, NextFunction } from 'express';
import * as userService from '@services/user.service.js';
import { sendSuccess } from '@utils/response.js';
import { getStringParam } from '@utils/request.js';

// ============================================
// USER PROFILE CONTROLLERS
// ============================================

/**
 * Get current user profile
 */
export const getUserProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const profile = await userService.getUserProfile(userId);
    sendSuccess(res, profile);
  } catch (error) {
    next(error);
  }
};

/**
 * Update user profile
 */
export const updateUserProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const updatedProfile = await userService.updateUserProfile(userId, req.body);
    sendSuccess(res, updatedProfile, 'Profile updated successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Change user password
 */
export const updatePassword = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { currentPassword, newPassword } = req.body;
    const result = await userService.updatePassword(userId, currentPassword, newPassword);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// ADDRESS CONTROLLERS
// ============================================

/**
 * Get all user addresses
 */
export const getUserAddresses = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addresses = await userService.getUserAddresses(userId);
    sendSuccess(res, addresses);
  } catch (error) {
    next(error);
  }
};

/**
 * Get single address by ID
 */
export const getAddressById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, 'address ID');
    const address = await userService.getAddressById(addressId, userId);
    sendSuccess(res, address);
  } catch (error) {
    next(error);
  }
};

/**
 * Create new address
 */
export const createAddress = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const address = await userService.createAddress(userId, req.body);
    sendSuccess(res, address, 'Address created successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Update address
 */
export const updateAddress = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, 'address ID');
    const updatedAddress = await userService.updateAddress(addressId, userId, req.body);
    sendSuccess(res, updatedAddress, 'Address updated successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Delete address
 */
export const deleteAddress = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, 'address ID');
    const result = await userService.deleteAddress(addressId, userId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};
