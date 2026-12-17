export interface LocaleMeta {
  code: string;
  nativeName: string;
  englishName: string;
  author?: string;
  isExternal?: boolean;
  filePath?: string;
}

export interface ExternalLocalePack {
  meta: LocaleMeta;
  messages: Record<string, unknown>;
}

export type TranslationParams = Record<string, string | number>;

type JoinDotPath<Prefix extends string, Key extends string> = Prefix extends ''
  ? Key
  : `${Prefix}.${Key}`;

export type NestedKeyOf<T, Prefix extends string = ''> = {
  [K in keyof T & string]: K extends '_meta'
    ? never
    : T[K] extends string
      ? JoinDotPath<Prefix, K>
      : T[K] extends Record<string, unknown>
        ? NestedKeyOf<T[K], JoinDotPath<Prefix, K>>
        : never;
}[keyof T & string];
