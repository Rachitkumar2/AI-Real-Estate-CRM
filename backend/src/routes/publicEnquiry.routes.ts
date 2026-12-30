import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validate } from '../middlewares/validate';
import { getPublicEnquiryForm, submitPublicEnquiry } from '../services/publicEnquiry.service';
import { publicEnquirySchema, type PublicEnquiry } from '../validators/publicEnquiry.validator';

const router = Router();
const enquiryLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  // Local direct requests and tunneled requests cannot choose their rate-limit key.
  keyGenerator: (req) => req.socket.remoteAddress ?? 'unknown',
  message: { success: false, error: { code: 'ENQUIRY_RATE_LIMIT', message: 'Too many attempts. Please try again later.' } },
});

router.get('/:identifier', validate({ params: publicEnquirySchema.params }), async (req, res, next) => {
  try {
    const form = await getPublicEnquiryForm(String(req.params.identifier));
    res.json({ success: true, data: form });
  } catch (error) {
    next(error);
  }
});

router.post('/:identifier', enquiryLimit, validate(publicEnquirySchema), async (req, res, next) => {
  try {
    await submitPublicEnquiry(String(req.params.identifier), req.body as PublicEnquiry);
    res.status(202).json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
