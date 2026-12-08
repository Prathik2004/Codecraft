import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler } from '../common/async-handler';
import { validateBody } from '../common/validate-body';
import { EnquiryModel } from '../db/models';
import { CreateEnquiryDto } from './dto/create-enquiry.dto';

export const enquiryRouter = Router();

enquiryRouter.post(
  '/',
  rateLimit({
    windowMs: 60_000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  validateBody(CreateEnquiryDto),
  asyncHandler(async (request, response) => {
    await EnquiryModel.create(request.body as CreateEnquiryDto);
    response.status(201).json({
      message: 'Thanks for reaching out. Your enquiry has been received.',
    });
  }),
);
