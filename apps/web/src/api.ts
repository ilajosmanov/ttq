import { ApiErrorBody } from '@tq/shared/api';
import ky, { isHTTPError } from 'ky';

export const api = ky.create({
  prefix: '/api',
  retry: 0,
  hooks: {
    beforeError: [
      ({ error }) => {
        const body = isHTTPError(error) ? ApiErrorBody.safeParse(error.data) : undefined;
        if (body?.success) error.message = body.data.error.message;
        return error;
      },
    ],
  },
});
