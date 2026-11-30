import { prisma } from "@config/database.js";
import { NotFoundError, BadRequestError, ForbiddenError } from "@utils/errors.js";
import type { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { revokeUserTokens } from "@services/token-revocation.service.js";

// ============================================
// USER PROFILE SERVICE
// ============================================

/**
 * Get user profile by ID
 */
export const getUserProfile = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      phoneNumber: true,
      role: true,
      emailVerified: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          orders: true,
          reviews: true,
        },
      },
    },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  return user;
};

/**
 * Update user profile
 */
export const updateUserProfile = async (
  userId: string,
  data: {
    fullName?: string;
    phoneNumber?: string;
  },
) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  if (!user.isActive) {
    throw new ForbiddenError("Account is deactivated");
  }

  // Only include fields that are actually being updated
  const updateData: Prisma.UserUpdateInput = {};
  if (data.fullName !== undefined) {
    updateData.fullName = data.fullName;
  }
  if (data.phoneNumber !== undefined) {
    updateData.phoneNumber = data.phoneNumber;
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    select: {
      id: true,
      email: true,
      fullName: true,
      phoneNumber: true,
      role: true,
      emailVerified: true,
      isActive: true,
      updatedAt: true,
    },
  });

  return updatedUser;
};

/**
 * Change user password
 */
export const updatePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  if (!user.isActive) {
    throw new ForbiddenError("Account is deactivated");
  }

  // Check if user registered via OAuth (no password)
  if (!user.password) {
    throw new BadRequestError(
      "Cannot change password for OAuth accounts. Your account was created using Google Sign-In.",
    );
  }

  // Verify current password
  const isPasswordValid = await bcrypt.compare(currentPassword, user.password);
  if (!isPasswordValid) {
    throw new BadRequestError("Current password is incorrect");
  }

  // Check if new password is same as current
  const isSamePassword = await bcrypt.compare(newPassword, user.password);
  if (isSamePassword) {
    throw new BadRequestError("New password must be different from current password");
  }

  // Hash new password
  const hashedPassword = await bcrypt.hash(newPassword, 10);

  await prisma.user.update({
    where: { id: userId },
    data: {
      password: hashedPassword,
    },
  });

  // Spec 053 §3: PUT /users/password is a second password-change path; it must
  // end every login just like POST /auth/change-password.
  await revokeUserTokens(userId);

  return { message: "Password updated successfully" };
};

// ============================================
// ADDRESS SERVICE
// ============================================

/**
 * Get all user addresses
 */
export const getUserAddresses = async (userId: string) => {
  const addresses = await prisma.address.findMany({
    where: { userId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });

  return addresses;
};

/**
 * Get address by ID
 */
export const getAddressById = async (addressId: string, userId: string) => {
  const address = await prisma.address.findFirst({
    where: {
      id: addressId,
      userId,
    },
  });

  if (!address) {
    throw new NotFoundError("Address not found");
  }

  return address;
};

/**
 * Create new address
 */
export const createAddress = async (
  userId: string,
  data: {
    fullName: string;
    phoneNumber: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    isDefault?: boolean;
  },
) => {
  // If this is set as default, unset other default addresses
  if (data.isDefault) {
    await prisma.address.updateMany({
      where: {
        userId,
        isDefault: true,
      },
      data: {
        isDefault: false,
      },
    });
  }

  // Name every field. This used to be `{ userId, ...data }`, so an extra `userId` in the request
  // body replaced the caller's own id and planted an address in someone else's account.
  const address = await prisma.address.create({
    data: {
      userId,
      fullName: data.fullName,
      phoneNumber: data.phoneNumber,
      addressLine1: data.addressLine1,
      addressLine2: data.addressLine2 ?? null,
      city: data.city,
      state: data.state,
      postalCode: data.postalCode,
      country: data.country,
      isDefault: data.isDefault ?? false,
    },
  });

  return address;
};

/**
 * Update address
 */
export const updateAddress = async (
  addressId: string,
  userId: string,
  data: {
    fullName?: string;
    phoneNumber?: string;
    addressLine1?: string;
    addressLine2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    isDefault?: boolean;
  },
) => {
  // Verify address belongs to user
  const existingAddress = await prisma.address.findFirst({
    where: {
      id: addressId,
      userId,
    },
  });

  if (!existingAddress) {
    throw new NotFoundError("Address not found");
  }

  // If this is set as default, unset other default addresses
  if (data.isDefault) {
    await prisma.address.updateMany({
      where: {
        userId,
        isDefault: true,
        NOT: {
          id: addressId,
        },
      },
      data: {
        isDefault: false,
      },
    });
  }

  // Only include fields that are actually being updated
  const updateData: Prisma.AddressUpdateInput = {};
  if (data.fullName !== undefined) updateData.fullName = data.fullName;
  if (data.phoneNumber !== undefined) updateData.phoneNumber = data.phoneNumber;
  if (data.addressLine1 !== undefined) updateData.addressLine1 = data.addressLine1;
  if (data.addressLine2 !== undefined) updateData.addressLine2 = data.addressLine2;
  if (data.city !== undefined) updateData.city = data.city;
  if (data.state !== undefined) updateData.state = data.state;
  if (data.postalCode !== undefined) updateData.postalCode = data.postalCode;
  if (data.country !== undefined) updateData.country = data.country;
  if (data.isDefault !== undefined) updateData.isDefault = data.isDefault;

  const updatedAddress = await prisma.address.update({
    where: { id: addressId },
    data: updateData,
  });

  return updatedAddress;
};

/**
 * Delete address
 */
export const deleteAddress = async (addressId: string, userId: string) => {
  // Verify address belongs to user
  const address = await prisma.address.findFirst({
    where: {
      id: addressId,
      userId,
    },
  });

  if (!address) {
    throw new NotFoundError("Address not found");
  }

  await prisma.address.delete({
    where: { id: addressId },
  });

  return { message: "Address deleted successfully" };
};
