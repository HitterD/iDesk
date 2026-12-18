import { ArgumentsHost, ConflictException, HttpException, InternalServerErrorException } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

const buildHost = () => {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => ({ url: '/api/tickets/t1/status' }) }),
  } as unknown as ArgumentsHost;
  return { host, json, status };
};

describe('HttpExceptionFilter', () => {
  it('keeps business fields of an object-bodied 4xx so clients can branch on code', () => {
    const { host, json, status } = buildHost();
    new HttpExceptionFilter().catch(
      new ConflictException({ code: 'SOME_CODE', message: 'Butuh konfirmasi', currentAssignee: { id: 'a', fullName: 'A' } }),
      host,
    );
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 409,
      message: 'Butuh konfirmasi',
      code: 'SOME_CODE',
      currentAssignee: { id: 'a', fullName: 'A' },
      path: '/api/tickets/t1/status',
    }));
  });

  it('forwards the bulk takeover tickets list', () => {
    const { host, json } = buildHost();
    const tickets = [{ id: 't1', ticketNumber: 'N-1', currentAssignee: { id: 'a', fullName: 'A' } }];
    new HttpExceptionFilter().catch(new ConflictException({ code: 'SOME_CODE', message: 'x', tickets }), host);
    expect(json.mock.calls[0][0]).toEqual(expect.objectContaining({ code: 'SOME_CODE', tickets }));
  });

  it('forwards request-flow phase and slotsOffered on 409 final-step conflicts', () => {
    const { host, json } = buildHost();
    new HttpExceptionFilter().catch(
      new ConflictException({ code: 'REQUEST_FLOW_FINAL_STEP_REQUIRED', message: 'x', phase: 'schedule', slotsOffered: true }),
      host,
    );
    expect(json.mock.calls[0][0]).toEqual(expect.objectContaining({
      code: 'REQUEST_FLOW_FINAL_STEP_REQUIRED',
      phase: 'schedule',
      slotsOffered: true,
    }));
  });

  it.each([
    [401, 'IPOP_LOCKED'],
    [401, 'WRONG_PASSWORD'],
    [401, 'ACCOUNT_DISABLED'],
    [401, 'SESSION_EXPIRED'],
    [401, 'SESSION_REPLACED'],
    [401, 'SESSION_REVOKED'],
    [429, 'ACCOUNT_LOCKED'],
  ])('forwards public auth errorCode %s %s without internal fields', (httpStatus, errorCode) => {
    const { host, json, status } = buildHost();
    new HttpExceptionFilter().catch(new HttpException({
      message: 'Public message', errorCode, details: { secret: 'x' }, stack: 'internal stack',
    }, httpStatus), host);
    expect(status).toHaveBeenCalledWith(httpStatus);
    const body = json.mock.calls[0][0];
    expect(body).toMatchObject({ statusCode: httpStatus, message: 'Public message', errorCode });
    expect(body).not.toHaveProperty('details');
    expect(body).not.toHaveProperty('stack');
  });

  it.each(['INTERNAL_DB_ERROR', { secret: 'x' }, 'USER_NOT_FOUND'])('drops non-public auth error codes %p', errorCode => {
    const { host, json } = buildHost();
    new HttpExceptionFilter().catch(new HttpException({ message: 'x', errorCode }, 401), host);
    expect(json.mock.calls[0][0]).not.toHaveProperty('errorCode');
  });

  it('drops body keys that are not allow-listed (e.g. errorCode on a conflict, renewal existingId)', () => {
    const { host, json } = buildHost();
    new HttpExceptionFilter().catch(
      new ConflictException({ message: 'x', errorCode: 'WRONG_PASSWORD', existingId: 'c1', existingVendor: 'V' }),
      host,
    );
    const body = json.mock.calls[0][0];
    expect(body).not.toHaveProperty('errorCode');
    expect(body).not.toHaveProperty('existingId');
    expect(body).not.toHaveProperty('existingVendor');
  });

  it('does not leak object fields of a 5xx', () => {
    const { host, json } = buildHost();
    new HttpExceptionFilter().catch(new InternalServerErrorException({ message: 'boom', secret: 'x', code: 'C', errorCode: 'IPOP_LOCKED' }), host);
    expect(json.mock.calls[0][0]).not.toHaveProperty('secret');
    expect(json.mock.calls[0][0]).not.toHaveProperty('code');
    expect(json.mock.calls[0][0]).not.toHaveProperty('errorCode');
  });
});
