import type { Request, Response, NextFunction } from "express";
import { quoteBasket } from "@services/quote.service.js";
import { sendSuccess } from "@utils/response.js";
import type { QuoteInput } from "@validators/quote.validator.js";

/**
 * Price quote (spec 057 §8). Public, for the cart and checkout; the staff variant is for the manual order screen.
 * Neither places an order, takes stock or counts a promo code as used.
 */

const answer = async (req: Request, res: Response, staff: boolean): Promise<void> => {
  const quote = await quoteBasket(req.body as QuoteInput, { userId: req.user?.id, staff });
  // A code the server accepts hands back its try at the guessing limit (see `quotePromoGuessLimiter`).
  res.locals.promoCodeAccepted =
    quote.promo.status === "applied" || quote.promo.status === "beaten";
  sendSuccess(res, { quote }, "Price quote");
};

export const quote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await answer(req, res, false);
  } catch (error) {
    next(error);
  }
};

export const staffQuote = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await answer(req, res, true);
  } catch (error) {
    next(error);
  }
};
