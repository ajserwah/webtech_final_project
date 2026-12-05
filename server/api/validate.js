// Small body validator. Throws ApiError(400, "badBody", ...) on the first problem.
//
//   validate(req.body, { token: "string", mode: ["story", "timed", "hard"] });
//
// Rules: "string" (non-empty), "number", "integer", "boolean", or an array of
// allowed values. Add "?" to a type ("string?") to make the field optional.
// Fields not listed in the rules are rejected.
// Rejecting unknown fields catches frontend typos early and stops anyone
// sneaking in extra fields (say, a score) that a route might pass on.
const { ApiError } = require("./errors");

function badBody(message) {
  return new ApiError(400, "badBody", message);
}

// Throws if value isn't the given type. Unknown type names pass silently, so
// check spelling when adding a rule.
function checkType(field, value, type) {
  if (type === "string" && (typeof value !== "string" || value.trim() === "")) {
    throw badBody(field + " must be a non-empty string.");
  }
  if (type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
    throw badBody(field + " must be a number.");
  }
  if (type === "integer" && !Number.isInteger(value)) {
    throw badBody(field + " must be a whole number.");
  }
  if (type === "boolean" && typeof value !== "boolean") {
    throw badBody(field + " must be true or false.");
  }
}

function validate(body, rules) {
  // A request with no body counts as {}, so routes with only optional fields
  // (or none, like logout) accept an empty POST.
  if (body === undefined || body === null) body = {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw badBody("The request body must be a JSON object.");
  }

  for (const field of Object.keys(body)) {
    // hasOwn, not "in": a field called "toString" must not count as allowed.
    if (!Object.hasOwn(rules, field)) {
      throw badBody(field + " is not an allowed field.");
    }
  }

  for (const [field, rule] of Object.entries(rules)) {
    const optional = typeof rule === "string" && rule.endsWith("?");
    const value = body[field];

    if (value === undefined) {
      if (optional) continue;
      throw badBody(field + " is required.");
    }

    if (Array.isArray(rule)) {
      if (!rule.includes(value)) {
        throw badBody(field + " must be one of: " + rule.join(", ") + ".");
      }
    } else {
      checkType(field, value, optional ? rule.slice(0, -1) : rule);
    }
  }

  return body;
}

module.exports = { validate };
