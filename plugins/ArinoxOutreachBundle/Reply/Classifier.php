<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Reply;

/**
 * Fixed rules for what an incoming message means. When in doubt a message is a reply,
 * because a reply stops the emails and that is the safe mistake.
 */
final class Classifier
{
    public const REPLY   = 'reply';
    public const OPT_OUT = 'opt_out';
    public const AUTO    = 'auto';
    public const IGNORE  = 'ignore';

    private const FREE_MAIL = [
        'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'outlook.com', 'hotmail.com',
        'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
        'rediffmail.com', 'zoho.com', 'zohomail.in', 'gmx.com', 'mail.com', 'yandex.com',
    ];

    public static function classify(Message $message): string
    {
        $headers = $message->headers;
        $local   = strtolower((string) strstr($message->from, '@', true));

        // Bounces are handled by Mautic's own monitored inbox; lists are not people.
        if (in_array($local, ['mailer-daemon', 'postmaster'], true) || isset($headers['list-id'])) {
            return self::IGNORE;
        }

        $auto = strtolower(trim($headers['auto-submitted'] ?? ''));
        if (('' !== $auto && 'no' !== $auto)
            || isset($headers['x-autoreply']) || isset($headers['x-autorespond'])
            || in_array(strtolower(trim($headers['precedence'] ?? '')), ['auto_reply', 'bulk', 'junk'], true)
            || preg_match('/^\s*(automatic reply|auto:|autoreply|out of( the)? office)/i', $message->subject)) {
            return self::AUTO;
        }

        if (preg_match('/^\s*unsubscribe\b/i', $message->subject)) {
            return self::OPT_OUT;
        }

        $text = self::newText($message->body);
        if (preg_match('/\b(unsubscribe|remove me|opt[ -]?out|do not (contact|email)|don\'t (contact|email))\b/i', $text)
            || preg_match('/^\s*((please|pls|kindly)\s+)?stop(\s+(emailing|sending|mailing|contacting|these)\b|\s*[.!,]*\s*$)/im', $text)) {
            return self::OPT_OUT;
        }

        return self::REPLY;
    }

    /**
     * What the sender typed, without the email they were answering.
     */
    public static function newText(string $body): string
    {
        $body  = str_replace(["\r\n", "\r"], "\n", $body);
        $parts = preg_split(
            '/^(\s*On\s[^\n]{5,200}(\n[^\n]{0,100})?\bwrote:\s*$|\s*-{2,}\s*(Original|Forwarded) [Mm]essage|\s*From:\s\S|_{10,}\s*$)/m',
            $body,
            2,
        );

        $lines = array_filter(
            explode("\n", $parts[0] ?? ''),
            static fn (string $line): bool => !str_starts_with(ltrim($line), '>') && !preg_match('/\breply\s+[\'"‘’“”]?stop/iu', $line),
        );

        return trim(implode("\n", $lines));
    }

    /**
     * The domain that identifies someone's employer, or null for a personal mail provider.
     */
    public static function companyDomain(string $email): ?string
    {
        $domain = strtolower(trim(substr((string) strrchr($email, '@'), 1)));

        return '' === $domain || in_array($domain, self::FREE_MAIL, true) ? null : $domain;
    }
}
