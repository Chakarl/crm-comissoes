# Ligar a proteção contra senhas vazadas

O avisador do banco apontou que o login do Supabase não confere se a senha já apareceu em vazamentos. Isso não se muda por migração SQL nem por código deste repositório. É um interruptor do painel, e esta alteração **não liga** esse interruptor.

A função existe no plano Pro ou superior. No plano gratuito o interruptor não fica disponível.

## Como ligar

1. Abra o projeto `crm-comissoes` no painel do Supabase.
2. Vá em **Authentication** → **Sign In / Providers** → **Email**.
   O atalho do painel é a página de provedores de e-mail do projeto.
3. Na parte de senha, ative **Prevent use of leaked passwords** (impedir senhas que já vazaram).
4. Salve.

A documentação fica em: [Password security](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

O que muda para quem já tem conta: a pessoa continua entrando com a senha atual. Na próxima troca de senha, uma senha conhecida em vazamentos é recusada.

Quem for subir o Supabase na própria máquina pode gravar o mesmo ajuste em `supabase/config.toml`:

```toml
[auth.password]
hibp_enabled = true
```

Não faça isso no banco de produção sem o ok de quem é dono do projeto.
