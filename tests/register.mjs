// Lets node --test import Vite-style extensionless specifiers ("./storage").
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (err?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith("."))
        return next(specifier + ".js", context);
      throw err;
    }
  },
});
