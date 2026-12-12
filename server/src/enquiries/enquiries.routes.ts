import { Router } from 'express';
import { asyncHandler } from '../common/async-handler';
import { validateBody } from '../common/validate-body';
import {
  enquiryDailyLimiter,
  enquiryLimiter,
} from '../common/security/rate-limits';
import { EnquiryModel } from '../db/models';
import { CreateEnquiryDto } from './dto/create-enquiry.dto';

export const enquiryRouter = Router();

enquiryRouter.post(
  '/',
  enquiryLimiter,
  enquiryDailyLimiter,
  validateBody(CreateEnquiryDto),
  asyncHandler(async (request, response) => {
    await EnquiryModel.create(request.body as CreateEnquiryDto);
    response.status(201).json({
      message: 'Thanks for reaching out. Your enquiry has been received.',
    });
  }),
);
