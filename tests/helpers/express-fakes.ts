import { jest } from "@jest/globals";
import type { Request, Response } from "express";

/** A unit test supplies only the parts of a request the code under test reads. The same object is returned. */
export const fakeRequest = (parts: object = {}): Request => parts as Request;

/** The same for a response. */
export const fakeResponse = (parts: object = {}): Response => parts as Response;

/** A `next` that records what it was given. */
export const fakeNext = () => jest.fn<(error?: unknown) => void>();
