/**
 * Safely extracts a string parameter from Express request params
 * Throws an error if the parameter is not a string
 */
export const getStringParam = (
  param: string | string[] | undefined,
  paramName: string = "parameter",
): string => {
  if (typeof param === "string") {
    return param;
  }
  throw new Error(`Invalid ${paramName}: expected string but got ${typeof param}`);
};

/**
 * Safely extracts an optional string parameter from Express request params
 */
export const getOptionalStringParam = (
  param: string | string[] | undefined,
): string | undefined => {
  if (typeof param === "string") {
    return param;
  }
  return undefined;
};
