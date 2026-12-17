import { z } from 'zod';
import { AppError } from '../errors.js';

export const DocIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/, 'معرف غير صالح.');

export const ProductCategorySchema = z.enum(['ropes', 'poles', 'tools', 'hardware', 'other']);

export const LoginWithTeamCodeSchema = z
  .object({
    code: z.string().trim().min(4).max(64),
    deviceId: z.string().trim().min(4).max(128).optional(),
  })
  .strict();

export const AdminCredentialsSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
  })
  .strict();

export const AdminLoginSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(1).max(128),
  })
  .strict();

export const PlaceOrderItemSchema = z
  .object({
    productId: DocIdSchema,
    qty: z.number().int().min(1).max(1000),
  })
  .strict();

export const PlaceOrderSchema = z
  .object({
    items: z.array(PlaceOrderItemSchema).min(1).max(50),
    idempotencyKey: z.string().uuid(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.items.length; i += 1) {
      const pid = data.items[i].productId;
      if (seen.has(pid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'لا يمكن تكرار نفس الصنف في سطرين منفصلين.',
          path: ['items', i, 'productId'],
        });
      }
      seen.add(pid);
    }
  });

export const CreateTeamSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    initialBalance: z.number().int().min(0).max(1_000_000).default(0),
    active: z.boolean().default(true),
  })
  .strict();

export const RegenerateTeamCodeSchema = z
  .object({
    teamId: DocIdSchema,
  })
  .strict();

export const SetTeamActiveSchema = z
  .object({
    teamId: DocIdSchema,
    active: z.boolean(),
  })
  .strict();

export const UpdateTeamNameSchema = z
  .object({
    teamId: DocIdSchema,
    name: z.string().trim().min(2).max(80),
  })
  .strict();

export const DeleteTeamSchema = z
  .object({
    teamId: DocIdSchema,
  })
  .strict();

export const AdjustCreditSchema = z
  .object({
    teamId: DocIdSchema,
    amount: z
      .number()
      .int()
      .refine((v) => v !== 0 && Math.abs(v) <= 1_000_000, {
        message: 'المبلغ يجب أن يكون عدداً صحيحاً غير صفري.',
      }),
    reason: z.string().trim().min(2).max(300),
    type: z.enum(['mission_reward', 'manual_adjustment']).optional(),
  })
  .strict();

const ProductBaseFields = {
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).default(''),
  category: ProductCategorySchema,
  price: z.number().int().min(1).max(1_000_000),
  maxPerOrder: z.number().int().min(1).max(500),
  stock: z.number().int().min(0).max(1_000_000).optional(),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  imageKey: z.string().trim().min(1).max(64),
  imageUrl: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((url) => /^https:\/\//i.test(url), {
      message: 'رابط الصورة يجب أن يبدأ بـ https:// فقط.',
    })
    .nullable()
    .optional(),
};

export const UpsertProductSchema = z
  .object({
    productId: DocIdSchema.optional(),
    ...ProductBaseFields,
  })
  .strict();

export const BulkImportProductItemSchema = z.object(ProductBaseFields).strict();

export const BulkImportProductsSchema = z
  .object({
    products: z.array(BulkImportProductItemSchema).min(1).max(50),
  })
  .strict();

export const SetProductActiveSchema = z
  .object({
    productId: DocIdSchema,
    active: z.boolean(),
  })
  .strict();

export const UpdateOrderStatusSchema = z
  .object({
    orderId: DocIdSchema,
    status: z.enum(['preparing', 'delivered']),
  })
  .strict();

export const CancelOrderSchema = z
  .object({
    orderId: DocIdSchema,
    reason: z.string().trim().min(2).max(300).optional(),
  })
  .strict();

export const SetStoreOpenSchema = z
  .object({
    storeOpen: z.boolean(),
    eventName: z.string().trim().min(2).max(120).optional(),
    handoutPointText: z.string().trim().min(2).max(200).optional(),
    leaderboardEnabled: z.boolean().optional(),
    arkProgressRule: z
      .object({
        missionsPerLayer: z.number().int().min(1).max(20),
        includePurchases: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

export function parseInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  rawData: unknown,
): z.output<TSchema> {
  const result = schema.safeParse(rawData);
  if (!result.success) {
    throw new AppError('invalid-argument', 'بيانات الطلب غير صالحة.');
  }
  return result.data;
}

export interface SessionActor {
  uid: string;
  role: 'team' | 'admin';
  teamId?: string;
  email?: string;
}

export function requireAdmin(actor: SessionActor | null | undefined): {
  uid: string;
  email: string;
} {
  if (!actor) {
    throw new AppError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
  }
  if (actor.role !== 'admin') {
    throw new AppError('permission-denied', 'هذه العملية متاحة للمشرفين فقط.');
  }
  return {
    uid: actor.uid,
    email: actor.email || 'admin',
  };
}

export function requireTeam(actor: SessionActor | null | undefined): {
  uid: string;
  teamId: string;
} {
  if (!actor) {
    throw new AppError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
  }
  if (actor.role !== 'team') {
    throw new AppError('permission-denied', 'هذه العملية متاحة للفرق المسجلة فقط.');
  }
  const parsed = DocIdSchema.safeParse(actor.teamId);
  if (!parsed.success) {
    throw new AppError('permission-denied', 'بيانات جلسة الفريق غير صالحة.');
  }
  return {
    uid: actor.uid,
    teamId: parsed.data,
  };
}
