// Services return { status, body } instead of touching Express, so the controller
// is the only place that knows about req / res.
export const reply = (status, body) => ({ status, body });
