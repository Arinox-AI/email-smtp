<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use MauticPlugin\ArinoxOutreachBundle\Reply\Message;

/**
 * Reads the reply mailbox without changing it: opened read only, bodies fetched with PEEK.
 */
final class ImapMailbox
{
    /**
     * @param array<string, mixed> $settings
     *
     * @return Message[]
     */
    public function since(array $settings, string $folder, \DateTimeInterface $since): array
    {
        $security = ['ssl' => '/imap/ssl', 'tls' => '/imap/tls', 'none' => '/imap/notls'][$settings['imap_security'] ?? 'ssl'] ?? '/imap/ssl';
        $server   = sprintf('{%s:%d%s}', $settings['imap_host'], (int) ($settings['imap_port'] ?: 993), $security);

        imap_timeout(IMAP_OPENTIMEOUT, 30);
        imap_timeout(IMAP_READTIMEOUT, 30);
        $box = @imap_open($server.imap_utf7_encode($folder), (string) $settings['imap_user'], (string) $settings['imap_password'], OP_READONLY, 1);
        if (false === $box) {
            throw new \RuntimeException("Could not open $folder: ".(imap_last_error() ?: 'unknown error'));
        }

        try {
            imap_errors();
            $uids = imap_search($box, 'SINCE "'.$since->format('d-M-Y').'"', SE_UID);
            if (false === $uids && ($error = imap_last_error())) {
                throw new \RuntimeException("Could not search $folder: $error");
            }

            return array_map(fn (int $uid): Message => $this->message($box, $uid), $uids ?: []);
        } finally {
            imap_errors();
            imap_close($box);
        }
    }

    private function message(\IMAP\Connection $box, int $uid): Message
    {
        $raw = imap_fetchheader($box, $uid, FT_UID);
        if (false === $raw || '' === $raw) {
            throw new \RuntimeException('Could not read a message header.');
        }
        $headers = [];
        foreach (preg_split('/\r?\n/', (string) preg_replace('/\r?\n[ \t]+/', ' ', $raw)) ?: [] as $line) {
            if (preg_match('/^([A-Za-z0-9-]+):\s*(.*)$/', $line, $match)) {
                $headers[strtolower($match[1])] = $match[2];
            }
        }

        $from    = '';
        $address = imap_rfc822_parse_adrlist($headers['from'] ?? '', 'invalid')[0] ?? null;
        if (isset($address->mailbox, $address->host)) {
            $from = strtolower($address->mailbox.'@'.$address->host);
        }
        $subject   = (string) iconv_mime_decode($headers['subject'] ?? '', ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
        $structure = imap_fetchstructure($box, $uid, FT_UID);
        if (false === $structure) {
            throw new \RuntimeException('Could not read a message.');
        }
        $body = $this->text($box, $uid, $structure, 'PLAIN');
        if (null === $body) {
            $html = (string) $this->text($box, $uid, $structure, 'HTML');
            $html = preg_replace(['~<blockquote\b.*</blockquote>~is', '~<(style|head)\b.*?</\1>~is', '~<br\s*/?>|</(p|div|li|tr)>~i'], ['', '', "\n"], $html);
            $body = html_entity_decode(strip_tags((string) $html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
        $id = trim($headers['message-id'] ?? '') ?: sha1($from.$subject.($headers['date'] ?? ''));

        return new Message($id, $from, $subject, $headers, $body);
    }

    private function text(\IMAP\Connection $box, int $uid, \stdClass $part, string $subtype, string $section = ''): ?string
    {
        if (TYPEMULTIPART === $part->type) {
            foreach ($part->parts ?? [] as $index => $child) {
                $found = $this->text($box, $uid, $child, $subtype, ('' === $section ? '' : $section.'.').($index + 1));
                if (null !== $found) {
                    return $found;
                }
            }

            return null;
        }
        if (TYPETEXT !== $part->type || strtoupper($part->subtype ?? 'PLAIN') !== $subtype) {
            return null;
        }

        $content = (string) imap_fetchbody($box, $uid, '' === $section ? '1' : $section, FT_UID | FT_PEEK);
        $content = match ($part->encoding) {
            ENCBASE64          => (string) base64_decode($content, false),
            ENCQUOTEDPRINTABLE => quoted_printable_decode($content),
            default            => $content,
        };
        foreach ($part->parameters ?? [] as $parameter) {
            if ('charset' === strtolower($parameter->attribute) && 'utf-8' !== strtolower($parameter->value)) {
                try {
                    return (string) mb_convert_encoding($content, 'UTF-8', $parameter->value);
                } catch (\ValueError) {
                    break;
                }
            }
        }

        return mb_scrub($content, 'UTF-8');
    }
}
