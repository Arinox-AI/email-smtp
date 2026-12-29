<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;

/**
 * Looks up only the people this plugin is allowed to touch: contacts tagged for outreach.
 */
final class Contacts
{
    public const READY = 'outreach-ready';
    public const LIVE  = 'outreach-live';

    public function __construct(private Connection $db)
    {
    }

    /**
     * @return int[]
     */
    public function withEmail(string $email): array
    {
        return $this->ids('LOWER(l.email) = :value', strtolower($email), [self::READY, self::LIVE]);
    }

    /**
     * @return int[]
     */
    public function atDomain(string $domain): array
    {
        return $this->ids("SUBSTRING_INDEX(LOWER(l.email), '@', -1) = :value", strtolower($domain), [self::READY, self::LIVE]);
    }

    /**
     * Waiting people who have not been blocked for any reason, oldest first.
     *
     * @return int[]
     */
    public function waiting(int $limit): array
    {
        $prefix = MAUTIC_TABLE_PREFIX;

        return $this->ids(
            "NOT EXISTS (SELECT 1 FROM {$prefix}lead_donotcontact d WHERE d.lead_id = l.id AND d.channel = 'email') AND :value = 1",
            1,
            [self::READY],
            $limit,
        );
    }

    public function recentBounces(int $days): int
    {
        $prefix = MAUTIC_TABLE_PREFIX;

        return (int) $this->db->fetchOne(
            "SELECT COUNT(DISTINCT d.lead_id) FROM {$prefix}lead_donotcontact d
              JOIN {$prefix}lead_tags_xref x ON x.lead_id = d.lead_id
              JOIN {$prefix}lead_tags t ON t.id = x.tag_id
             WHERE d.channel = 'email' AND d.reason = 2 AND d.date_added >= :since AND t.tag = :tag",
            ['since' => gmdate('Y-m-d H:i:s', time() - $days * 86400), 'tag' => self::LIVE],
        );
    }

    /**
     * @param string[] $tags
     *
     * @return int[]
     */
    private function ids(string $where, string|int $value, array $tags, ?int $limit = null): array
    {
        $prefix = MAUTIC_TABLE_PREFIX;
        $sql    = "SELECT DISTINCT l.id FROM {$prefix}leads l
                     JOIN {$prefix}lead_tags_xref x ON x.lead_id = l.id
                     JOIN {$prefix}lead_tags t ON t.id = x.tag_id
                    WHERE t.tag IN (:tags) AND $where ORDER BY l.id";
        if (null !== $limit) {
            $sql .= ' LIMIT '.max(0, $limit);
        }

        return array_map('intval', $this->db->fetchFirstColumn($sql, ['tags' => $tags, 'value' => $value], ['tags' => ArrayParameterType::STRING]));
    }
}
