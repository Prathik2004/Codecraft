import { NotFoundException } from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { UpdateTeacherProfileDto } from '../dto/workspace.dto';
import { zonedParts } from './workspace-time';
import { WorkspaceDomain } from './workspace-domain';

/** Teacher profile and onboarding. */
export class TeacherProfileService extends WorkspaceDomain {
  async getTeacherProfile(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    const profile = await this.teachers
      .findOne({ _id: teacherId, isActive: true })
      .select(
        'name email phone meetingUrl timeZone currency onboardingCompleted',
      )
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }

  async completeTeacherOnboarding(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    const profile = await this.teachers
      .findOneAndUpdate(
        { _id: teacherId, isActive: true },
        { $set: { onboardingCompleted: true } },
        { new: true },
      )
      .select(
        'name email phone meetingUrl timeZone currency onboardingCompleted',
      )
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }

  async updateTeacherProfile(
    user: AuthenticatedUser,
    input: UpdateTeacherProfileDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    this.assertMeetingUrl(input.meetingUrl);
    zonedParts(new Date(), input.timeZone);
    const profile = await this.teachers
      .findOneAndUpdate(
        { _id: teacherId, isActive: true },
        {
          $set: {
            meetingUrl: input.meetingUrl,
            timeZone: input.timeZone,
            ...(input.currency ? { currency: input.currency } : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .select(
        'name email phone meetingUrl timeZone currency onboardingCompleted',
      )
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }
}
