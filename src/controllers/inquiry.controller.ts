import type { Request, Response, NextFunction } from 'express';
import * as inquiryService from '@services/inquiry.service.js';
import type { CreateInquiryInput } from '@validators/inquiry.validator.js';
import { sendCreated } from '@utils/response.js';

/**
 * Submit a bulk-order / school-list inquiry (public endpoint — spec 045).
 *
 * `validateBody(createInquirySchema)` has already replaced `req.body` with the cleaned values
 * (phone as international digits, trimmed text, an empty email as "none", unknown fields dropped).
 */
export const createInquiry = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = await inquiryService.createInquiry(req.body as CreateInquiryInput, req.ip);
    sendCreated(
      res,
      { id },
      'Thank you! We have your request and will reply on WhatsApp or by email.',
    );
  } catch (error) {
    next(error);
  }
};
