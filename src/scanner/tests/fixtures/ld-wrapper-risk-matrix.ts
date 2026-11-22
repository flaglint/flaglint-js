import LaunchDarkly from "launchdarkly-node-server-sdk";

declare function flagPredicate<T>(flagKey: string, defaultValue: T): T;
declare const context: unknown;
declare const dynamicKey: string;

const ldClient = LaunchDarkly.init("sdk-key");

export const directStatic = ldClient.boolVariation("direct-static", context, false);
export const directDynamic = ldClient.boolVariation(dynamicKey, context, false);
export const wrapperStatic = flagPredicate("wrapper-static", false);
export const wrapperDynamic = flagPredicate(dynamicKey, false);
export const mixedDirect = ldClient.boolVariation("mixed-key", context, false);
export const mixedWrapper = flagPredicate("mixed-key", false);
